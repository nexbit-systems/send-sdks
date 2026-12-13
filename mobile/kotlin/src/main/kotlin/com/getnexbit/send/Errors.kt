package com.getnexbit.send

/**
 * An error from Nexbit Send, or from reaching it.
 *
 * [status] is the HTTP status (0 when the request never got an answer), [code] the stable machine-readable code from
 * the error envelope (for example `client_token_exhausted`, `missing_field`, `network_error`), [param] the offending
 * field as a dotted path when there is one, and [requestId] the id to quote to support.
 */
public class NexbitSendException(
    message: String,
    public val status: Int,
    public val code: String,
    public val type: String? = null,
    public val param: String? = null,
    public val requestId: String? = null,
    /** Seconds the server asked to wait (Retry-After), when it sent one. */
    public val retryAfterSeconds: Long? = null,
    cause: Throwable? = null,
) : RuntimeException(message, cause) {
    /** True for a client token that expired, was revoked, or is unknown: ask your server for a new one. */
    public val isClientTokenInvalid: Boolean
        get() = code == "client_token_expired" || code == "client_token_revoked" || code == "invalid_client_token"

    override fun toString(): String = "NexbitSendException(status=$status, code=$code, message=$message" +
        (param?.let { ", param=$it" } ?: "") + (requestId?.let { ", requestId=$it" } ?: "") + ")"
}
