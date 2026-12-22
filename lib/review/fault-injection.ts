import 'server-only';

import { DeepSeekApiError } from '@/lib/ai/deepseek-client';
import { isValidAgentRole } from '@/lib/ai/prompts';
import type { AgentRole } from '@/lib/types/review';

export interface FaultInjectionSpec {
  role: AgentRole;
  statusCode: number;
}

/**
 * Parses dev-only fault injection header or env variable, e.g. "structure:504".
 * Strictly disabled in production builds.
 */
export function parseFaultInjection(headerValue?: string | null): FaultInjectionSpec | null {
  if (process.env.NODE_ENV === 'production') {
    return null;
  }

  const raw = (headerValue?.trim() || process.env.DEBUG_INJECT_AGENT_ERROR?.trim() || '').trim();
  if (!raw) return null;

  const [rolePart, codePart] = raw.split(':');
  if (!rolePart || !isValidAgentRole(rolePart)) {
    return null;
  }

  const statusCode = Number.parseInt(codePart || '504', 10);
  return {
    role: rolePart,
    statusCode: Number.isFinite(statusCode) ? statusCode : 504,
  };
}

export function maybeThrowInjectedFault(
  role: AgentRole,
  spec?: FaultInjectionSpec | null
): void {
  if (!spec || spec.role !== role) return;
  if (process.env.NODE_ENV === 'production') return;

  if (spec.statusCode === 504) {
    throw new DeepSeekApiError(`模拟故障注入：${role} Agent 返回 HTTP 504 Gateway Timeout`, {
      statusCode: 504,
      isTimeout: true,
      retryable: true,
    });
  }

  throw new DeepSeekApiError(`模拟故障注入：${role} Agent 返回 HTTP ${spec.statusCode}`, {
    statusCode: spec.statusCode,
    isTimeout: false,
    retryable: spec.statusCode >= 500 || spec.statusCode === 429,
  });
}
