export class ApiError extends Error {
  constructor({ code, message, details, requestId }, status) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
    this.requestId = requestId;
    this.status = status;
  }

  static fromResponse(payload, status) {
    const error = payload?.error;
    return new ApiError(
      {
        code: error?.code ?? 'INTERNAL',
        message: error?.message ?? `Request failed (HTTP ${status}).`,
        details: error?.details,
        requestId: payload?.requestId
      },
      status
    );
  }
}

/** Turns the optional `details` of an error envelope into readable lines. */
export function detailLines(details) {
  if (!details) return [];
  const items = Array.isArray(details) ? details : [details];
  return items.map((item) => {
    if (typeof item === 'string') return item;
    const subject = item.name ?? item.field ?? item.path ?? item.facilityId;
    const reasons = item.reasons?.map((reason) => reason.message).join('; ');
    const text = item.message ?? reasons ?? JSON.stringify(item);
    return subject ? `${[].concat(subject).join('.')}: ${text}` : text;
  });
}
