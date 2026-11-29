# Optional local docs reranker

This is a manual development service, separate from the TypeScript product. It implements the
normalized TEI `/rerank` wire API using the official
[Qwen3 reranker input format and yes/no logits](https://huggingface.co/Qwen/Qwen3-Reranker-0.6B).
The model revision and instruction are pinned in `server.py`. Native TEI support for this causal
reranker is not assumed; this helper supplies the compatible endpoint.

Use a separate Python environment. Install the [PyTorch build appropriate for your GPU](https://pytorch.org/get-started/locally/)
and `pip install -r tools/docs-reranker/requirements.txt`, then run:

```bash
python tools/docs-reranker/server.py
```

The default is CUDA, FP16, SDPA, model batches of four, 8192 tokens including the model template,
and loopback port 11436. The model is downloaded into the normal Hugging Face cache on first start.
`GET /health` succeeds after loading. Keep the process running while searching. This helper is a
serial, unauthenticated local development endpoint; do not expose it as a network service.
`--device cpu` uses FP32 and is available for experimentation, but its latency and calibration
are not covered by the recorded GPU results. The measured environment used PyTorch 2.11.0+cu128,
Transformers 4.57.6 and an RTX 4070 Ti SUPER. The product does not install or start this service.

Add to `.nevo/local/config.yaml`, retaining the existing embedding settings:

```yaml
ai:
  embeddings:
    baseUrl: http://127.0.0.1:11434/v1
    model: qwen3-embedding:0.6b
    queryInstruction: "Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: "
    minSimilarity: 0.37
  reranking:
    baseUrl: http://127.0.0.1:11436
    minScore: 0.01
```

Both thresholds belong to this model/instruction/candidate profile. Read the
[calibration report](../docs/eval/reports/2026-11-29-reranking/README.md) before changing them.
No global default is added. All automated tests use fakes and never load this model.
