export const DEFAULT_WECOM_API_BASE = 'https://qyapi.weixin.qq.com';
const MAX_WECOM_TEXT_BYTES = 2040;
const TOKEN_REFRESH_BUFFER_SECONDS = 120;

export interface WeComConfig {
  readonly corpId: string;
  readonly agentId: number;
  readonly secret: string;
  readonly toUser: string;
  readonly apiBase: string;
}

export type WeComErrorKind =
  | 'ip_not_whitelisted'
  | 'token_invalid'
  | 'api_error'
  | 'network_error'
  | 'config_error';

export class WeComError extends Error {
  readonly kind: WeComErrorKind;
  readonly code: number;
  readonly errmsg: string;
  readonly egressIp: string | null;

  constructor(params: {
    readonly kind: WeComErrorKind;
    readonly code: number;
    readonly errmsg: string;
    readonly egressIp?: string | null;
    readonly message: string;
  }) {
    super(params.message);
    this.name = 'WeComError';
    this.kind = params.kind;
    this.code = params.code;
    this.errmsg = params.errmsg;
    this.egressIp = params.egressIp ?? null;
  }
}

export interface WeComSendResult {
  readonly msgid: string | null;
  readonly invaliduser: string | null;
}

export interface WeComClient {
  getAccessToken(forceRefresh?: boolean): Promise<string>;
  sendText(content: string): Promise<WeComSendResult>;
}

export interface WeComClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly nowFn?: () => number;
}

export type WeComConfigParseResult =
  | { readonly ok: true; readonly config: WeComConfig }
  | { readonly ok: false; readonly missing: readonly string[]; readonly error: string };

interface TokenResponse {
  readonly errcode: number;
  readonly errmsg: string;
  readonly accessToken: string | null;
  readonly expiresIn: number | null;
}

interface SendMessageResponse {
  readonly errcode: number;
  readonly errmsg: string;
  readonly msgid: string | null;
  readonly invaliduser: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractEgressIp(errmsg: string): string | null {
  const labeled = errmsg.match(/from\s+ip:\s*([0-9a-fA-F.:]+)/i);
  if (labeled !== null && labeled[1] !== undefined) {
    return labeled[1];
  }
  const ipv4 = errmsg.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
  if (ipv4 !== null && ipv4[0] !== undefined) {
    return ipv4[0];
  }
  return null;
}

function buildApiError(errcode: number, errmsg: string): WeComError {
  if (errcode === 60020) {
    const egressIp = extractEgressIp(errmsg);
    const ipHint =
      egressIp !== null
        ? `当前出口 IP 为 ${egressIp}`
        : '未能从返回信息解析出口 IP';
    return new WeComError({
      kind: 'ip_not_whitelisted',
      code: 60020,
      errmsg,
      egressIp,
      message: `WeCom 拒绝访问 (errcode 60020)：${ipHint}。请将该 IP 加入企业微信管理后台「自建应用 -> 企业可信IP」，或在 .env 中配置 WECOM_API_BASE 指向已加白的固定出口反向代理。原始错误：${errmsg}`,
    });
  }

  if (errcode === 40014 || errcode === 42001) {
    return new WeComError({
      kind: 'token_invalid',
      code: errcode,
      errmsg,
      message: `WeCom access_token 无效或已过期 (errcode ${String(errcode)}): ${errmsg}`,
    });
  }

  return new WeComError({
    kind: 'api_error',
    code: errcode,
    errmsg,
    message: `WeCom API error (errcode ${String(errcode)}): ${errmsg}`,
  });
}

function parseTokenResponse(raw: unknown): TokenResponse {
  if (!isPlainObject(raw)) {
    throw new WeComError({
      kind: 'api_error',
      code: -1,
      errmsg: 'Malformed gettoken response',
      message: 'WeCom gettoken returned a non-object JSON payload.',
    });
  }

  const errcode = typeof raw['errcode'] === 'number' ? raw['errcode'] : -1;
  const errmsg = typeof raw['errmsg'] === 'string' ? raw['errmsg'] : 'unknown error';
  const accessToken = typeof raw['access_token'] === 'string' ? raw['access_token'] : null;
  const expiresIn = typeof raw['expires_in'] === 'number' ? raw['expires_in'] : null;

  return { errcode, errmsg, accessToken, expiresIn };
}

function parseSendMessageResponse(raw: unknown): SendMessageResponse {
  if (!isPlainObject(raw)) {
    throw new WeComError({
      kind: 'api_error',
      code: -1,
      errmsg: 'Malformed message/send response',
      message: 'WeCom message/send returned a non-object JSON payload.',
    });
  }

  const errcode = typeof raw['errcode'] === 'number' ? raw['errcode'] : -1;
  const errmsg = typeof raw['errmsg'] === 'string' ? raw['errmsg'] : 'unknown error';
  const msgid = typeof raw['msgid'] === 'string' ? raw['msgid'] : null;
  const invaliduser =
    typeof raw['invaliduser'] === 'string' && raw['invaliduser'].length > 0
      ? raw['invaliduser']
      : null;

  return { errcode, errmsg, msgid, invaliduser };
}

export function truncateWeComText(
  content: string,
  maxBytes = MAX_WECOM_TEXT_BYTES,
): string {
  if (Buffer.byteLength(content, 'utf8') <= maxBytes) {
    return content;
  }

  const suffix = '\n...(内容已截断)';
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  const limit = Math.max(0, maxBytes - suffixBytes);

  let usedBytes = 0;
  let result = '';
  for (const char of content) {
    const charBytes = Buffer.byteLength(char, 'utf8');
    if (usedBytes + charBytes > limit) {
      break;
    }
    result += char;
    usedBytes += charBytes;
  }

  return `${result}${suffix}`;
}

export function parseWeComConfigFromEnv(
  env: NodeJS.ProcessEnv,
): WeComConfigParseResult {
  const corpId = env['WECOM_CORP_ID']?.trim() ?? '';
  const agentIdRaw = env['WECOM_AGENT_ID']?.trim() ?? '';
  const secret = env['WECOM_SECRET']?.trim() ?? '';
  const toUser = env['WECOM_TO_USER']?.trim() || '@all';
  const apiBaseRaw = env['WECOM_API_BASE']?.trim() || DEFAULT_WECOM_API_BASE;

  const missing: string[] = [];
  if (corpId.length === 0) {
    missing.push('WECOM_CORP_ID');
  }
  if (agentIdRaw.length === 0) {
    missing.push('WECOM_AGENT_ID');
  }
  if (secret.length === 0) {
    missing.push('WECOM_SECRET');
  }

  if (missing.length > 0) {
    return {
      ok: false,
      missing,
      error: `Missing required WeCom environment variables: ${missing.join(', ')}`,
    };
  }

  const agentId = Number.parseInt(agentIdRaw, 10);
  if (!Number.isInteger(agentId) || agentId <= 0 || String(agentId) !== agentIdRaw) {
    return {
      ok: false,
      missing: [],
      error: `WECOM_AGENT_ID must be a positive integer, got: ${agentIdRaw}`,
    };
  }

  const apiBase = apiBaseRaw.replace(/\/+$/, '');
  return {
    ok: true,
    config: {
      corpId,
      agentId,
      secret,
      toUser,
      apiBase,
    },
  };
}

export function createWeComClient(
  config: WeComConfig,
  options?: WeComClientOptions,
): WeComClient {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const nowFn = options?.nowFn ?? (() => Date.now());
  const apiBase = config.apiBase.replace(/\/+$/, '');

  let cachedToken: { readonly value: string; readonly expiresAtMs: number } | null = null;

  async function requestJson(
    url: string,
    init: RequestInit,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(12_000),
      });
    } catch (error: unknown) {
      const baseDetail = error instanceof Error ? error.message : String(error);
      const causeDetail =
        error instanceof Error && error.cause !== undefined
          ? ` (${error.cause instanceof Error ? error.cause.message : String(error.cause)})`
          : '';
      const detail = `${baseDetail}${causeDetail}`;
      throw new WeComError({
        kind: 'network_error',
        code: -1,
        errmsg: detail,
        message: `WeCom network request failed: ${detail}`,
      });
    }

    if (!response.ok) {
      throw new WeComError({
        kind: 'network_error',
        code: response.status,
        errmsg: response.statusText,
        message: `WeCom HTTP error ${String(response.status)} ${response.statusText}`,
      });
    }

    const bodyText = await response.text();
    try {
      return JSON.parse(bodyText);
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new WeComError({
        kind: 'api_error',
        code: -1,
        errmsg: detail,
        message: `WeCom returned invalid JSON: ${detail}`,
      });
    }
  }

  async function getAccessToken(forceRefresh = false): Promise<string> {
    const nowMs = nowFn();
    if (!forceRefresh && cachedToken !== null && nowMs < cachedToken.expiresAtMs) {
      return cachedToken.value;
    }

    const url = `${apiBase}/cgi-bin/gettoken?corpid=${encodeURIComponent(config.corpId)}&corpsecret=${encodeURIComponent(config.secret)}`;
    const raw = await requestJson(url, { method: 'GET' });
    const parsed = parseTokenResponse(raw);

    if (parsed.errcode !== 0) {
      throw buildApiError(parsed.errcode, parsed.errmsg);
    }
    if (parsed.accessToken === null || parsed.accessToken.length === 0) {
      throw new WeComError({
        kind: 'api_error',
        code: -1,
        errmsg: 'Missing access_token in response',
        message: 'WeCom gettoken succeeded without returning access_token.',
      });
    }

    const expiresInSeconds = parsed.expiresIn ?? 7200;
    const effectiveTtlSeconds = Math.max(0, expiresInSeconds - TOKEN_REFRESH_BUFFER_SECONDS);
    cachedToken = {
      value: parsed.accessToken,
      expiresAtMs: nowMs + effectiveTtlSeconds * 1000,
    };

    return parsed.accessToken;
  }

  async function postTextWithToken(
    accessToken: string,
    content: string,
  ): Promise<SendMessageResponse> {
    const url = `${apiBase}/cgi-bin/message/send?access_token=${encodeURIComponent(accessToken)}`;
    const payload = {
      touser: config.toUser,
      msgtype: 'text',
      agentid: config.agentId,
      text: {
        content: truncateWeComText(content),
      },
      safe: 0,
    };

    const raw = await requestJson(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
    });

    return parseSendMessageResponse(raw);
  }

  async function sendText(content: string): Promise<WeComSendResult> {
    let token = await getAccessToken(false);
    let response = await postTextWithToken(token, content);

    if (response.errcode === 40014 || response.errcode === 42001) {
      cachedToken = null;
      token = await getAccessToken(true);
      response = await postTextWithToken(token, content);
    }

    if (response.errcode !== 0) {
      throw buildApiError(response.errcode, response.errmsg);
    }

    return {
      msgid: response.msgid,
      invaliduser: response.invaliduser,
    };
  }

  return {
    getAccessToken,
    sendText,
  };
}
