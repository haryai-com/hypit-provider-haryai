import { EndpointServiceError } from "@hypit/hypit/endpoint";
import { EndpointHttpError, retryAfterMs } from "@hypit/hypit/endpoint/http";

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/** A result link is a capability, not diagnostics: keep the reason, drop any URL. */
export function redactUrls(value: string): string {
  return value.replace(/https?:\/\/\S+/giu, "[url]");
}

export class HaryAiServiceError extends EndpointServiceError {}

/**
 * HaryAI answers errors in three shapes: its own `{ error: { message, type, code } }`
 * (key, model, balance), ModelArk's `{ error: { code, message } }`, and Model
 * Studio's `{ code, message, request_id }`. Keep the code, the message and the
 * HTTP facts of whichever arrived.
 */
export class HaryAiHttpError extends EndpointHttpError {
  constructor(status: number, headers: Headers, bodyText: string,
    request: { readonly method: string; readonly path: string; readonly model?: string }) {
    let body: Record<string, unknown> | undefined;
    try { body = record(JSON.parse(bodyText)); } catch { /* a proxy's HTML or plain text */ }
    const error = record(body?.error) ?? body;
    const code = text(error?.code) ?? (status === 401 ? "HARYAI_UNAUTHORIZED" : "HARYAI_HTTP_ERROR");
    const reason = text(error?.message) ?? (error === undefined ? text(bodyText.slice(0, 2000)) : undefined);
    const requestId = text(body?.request_id) ?? text(headers.get("x-request-id")) ?? text(headers.get("x-oneapi-request-id"));
    const retryAfter = retryAfterMs(headers);
    const facts = [
      `HaryAI HTTP ${status}`, code, `${request.method} ${request.path}`,
      ...(request.model === undefined ? [] : [`model=${request.model}`]),
      ...(requestId === undefined ? [] : [`request=${requestId}`]),
      ...(retryAfter === undefined ? [] : [`retry-after=${retryAfter}ms`]),
    ];
    const hint = code === "insufficient_user_quota" || status === 402 ? " (top up the HaryAI balance)" : "";
    super(code, `${facts.join("; ")}${reason === undefined ? "" : `: ${redactUrls(reason)}`}${hint}`, status, retryAfter);
  }
}

/** A finished task that failed, in ModelArk's or Model Studio's shape; `undefined` otherwise. */
export function haryAiTaskFailure(protocol: "ark" | "dashscope", task: Record<string, unknown>, id: string): HaryAiServiceError | undefined {
  if (protocol === "ark") {
    if (task.status !== "failed") return undefined;
    const error = record(task.error);
    const code = text(error?.code) ?? "HARYAI_TASK_FAILED";
    const reason = text(error?.message);
    return new HaryAiServiceError(code, `HaryAI task ${id} failed; ${code}${reason === undefined ? "" : `: ${redactUrls(reason)}`}`);
  }
  const output = record(task.output) ?? {};
  const status = String(output.task_status);
  if (status !== "FAILED" && status !== "CANCELED" && status !== "UNKNOWN") return undefined;
  const code = text(output.code) ?? `HARYAI_TASK_${status}`;
  const reason = text(output.message);
  return new HaryAiServiceError(code, `HaryAI task ${id} ${status.toLowerCase()}; ${code}${reason === undefined ? "" : `: ${redactUrls(reason)}`}`);
}
