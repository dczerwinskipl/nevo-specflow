// The record of a process's identity as the durable records keep it (the document-change journal,
// the lease, the manual commit): the type and its structural guard only. Proving an executor alive
// or dead (`proveExecutorState`, the process table) stays in project infrastructure; the pure
// document-change model reaches the identity through this durable-core boundary, never `project/`.
export { isExecutorIdentity, type ExecutorIdentity } from '../../project/process/executor-identity';
