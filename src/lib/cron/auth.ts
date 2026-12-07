import { timingSafeEqualStr } from "@/lib/crypto";
import { getServerEnv } from "@/lib/env";

export function isAuthorizedCronRequest(request: Request): boolean {
  const env = getServerEnv();
  const allowedSecrets = [env.CRON_SECRET, env.WORKER_SHARED_SECRET].filter(
    (s): s is string => Boolean(s && s.trim().length > 0)
  );
  if (allowedSecrets.length === 0) return false;

  const authHeader = request.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerSecret = (request.headers.get("x-cron-secret") || "").trim();

  for (const candidate of [bearer, headerSecret]) {
    if (!candidate) continue;
    if (allowedSecrets.some((sec) => timingSafeEqualStr(candidate, sec))) {
      return true;
    }
  }
  return false;
}
