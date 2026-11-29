"""Optional local Qwen3 reranker for manual docs evaluation; never imported by the product or CI."""

import argparse
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

MODEL = "Qwen/Qwen3-Reranker-8B"
REVISION = "77d193c791ed757ca307ee72715aa132723da912"
INSTRUCTION = "Given a web search query, retrieve relevant passages that answer the query"
PREFIX = (
    '<|im_start|>system\nJudge whether the Document meets the requirements based on the Query '
    'and the Instruct provided. Note that the answer can only be "yes" or "no".<|im_end|>\n'
    '<|im_start|>user\n'
)
SUFFIX = '<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=11436)
    args = parser.parse_args()
    torch.set_num_threads(4)
    tokenizer = AutoTokenizer.from_pretrained(MODEL, revision=REVISION, padding_side="left")
    model = AutoModelForCausalLM.from_pretrained(
        MODEL,
        revision=REVISION,
        torch_dtype=torch.float16,
        attn_implementation="sdpa",
        device_map="cuda",
        quantization_config=BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.float16,
        ),
    ).eval()
    head = tokenizer.encode(PREFIX, add_special_tokens=False)
    tail = tokenizer.encode(SUFFIX, add_special_tokens=False)
    yes = tokenizer.convert_tokens_to_ids("yes")
    no = tokenizer.convert_tokens_to_ids("no")

    def score(query, texts):
        scores = []
        for offset in range(0, len(texts), 16):
            inputs = []
            for text in texts[offset:offset + 16]:
                body = f"<Instruct>: {INSTRUCTION}\n<Query>: {query}\n<Document>: {text}"
                tokens = tokenizer.encode(body, add_special_tokens=False)
                inputs.append(head + tokens[:8192 - len(head) - len(tail)] + tail)
            batch = tokenizer.pad({"input_ids": inputs}, padding=True, return_tensors="pt")
            with torch.inference_mode():
                logits = model(
                    **batch.to("cuda"), logits_to_keep=1, use_cache=False
                ).logits[:, -1, :].float()
                scores.extend((logits[:, yes] - logits[:, no]).sigmoid().tolist())
        return sorted(
            [{"index": i, "score": value} for i, value in enumerate(scores)],
            key=lambda row: (-row["score"], row["index"]),
        )

    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, value):
            payload = json.dumps(value).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            try:
                self.wfile.write(payload)
            except (BrokenPipeError, ConnectionResetError):
                pass  # The caller's bounded search deadline may already have elapsed.

        def do_GET(self):
            self.reply(200 if self.path == "/health" else 404, {"model": MODEL, "revision": REVISION})

        def do_POST(self):
            if self.path != "/rerank":
                self.reply(404, {"error": "unknown path"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 2_000_000:
                    raise ValueError("invalid content length")
                value = json.loads(self.rfile.read(length))
                query, texts = value["query"], value["texts"]
                if (
                    not isinstance(query, str) or not isinstance(texts, list)
                    or not 1 <= len(texts) <= 32 or value.get("raw_scores", False) is not False
                    or any(not isinstance(text, str) for text in texts)
                ):
                    raise ValueError("invalid request")
            except (ValueError, TypeError, KeyError):
                self.reply(400, {"error": "expected query, 1..32 texts and raw_scores=false"})
                return
            try:
                self.reply(200, score(query, texts))
            except Exception:
                self.reply(500, {"error": "model inference failed"})

        def log_message(self, *_args):
            pass  # Do not log queries, document contents or request credentials.

    # Initialize CUDA kernels before advertising readiness, outside a search's bounded deadline.
    with torch.inference_mode():
        warm = tokenizer(
            ["Software documentation and relevant technical instructions. " * 100] * 8,
            return_tensors="pt", padding=True,
        ).to("cuda")
        model(**warm, logits_to_keep=1, use_cache=False)
        del warm
    print(json.dumps({"ready": MODEL, "revision": REVISION, "port": args.port}), flush=True)
    HTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
