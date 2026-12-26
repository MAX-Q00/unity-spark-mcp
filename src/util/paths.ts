import { homedir } from "node:os";
import { join } from "node:path";

export function defaultStateDir(): string {
  return process.env.UNITY_SPARK_STATE_DIR ?? join(homedir(), ".unity-spark-mcp");
}

export function defaultRecordingDir(): string {
  return process.env.UNITY_SPARK_RECORDING_DIR ?? join(process.cwd(), "recordings");
}

export function defaultProcedureLogPath(): string {
  return process.env.UNITY_SPARK_PROCEDURE_LOG ?? join(process.cwd(), "procedure_log.md");
}
