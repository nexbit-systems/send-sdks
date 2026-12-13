package com.getnexbit.send

import java.time.Instant
import kotlinx.serialization.json.JsonObject

/** A client token minted by your server (`POST /v1/client-tokens`), as your app receives it. */
public data class ClientToken(
    /** `nbct_live_...` or `nbct_test_...`. */
    public val token: String,
    /** When the token stops working. The client refreshes a little before. */
    public val expiresAt: Instant,
) {
    override fun toString(): String = "ClientToken(token=${token.take(14)}…, expiresAt=$expiresAt)"
}

/** Gives the client a fresh client token, usually by calling your own backend. Called again when one expires. */
public fun interface ClientTokenProvider {
    public suspend fun fetch(): ClientToken
}

/** A message to send. With a client token only [from], [to], [cc], [templateId], [templateData], [tags] and [metadata] are allowed. */
public data class SendRequest @JvmOverloads constructor(
    public val from: String,
    public val to: List<String>,
    public val templateId: String? = null,
    public val templateData: Map<String, Any?> = emptyMap(),
    public val cc: List<String> = emptyList(),
    /** Server use only: a client token cannot send raw content. */
    public val subject: String? = null,
    /** Server use only. */
    public val html: String? = null,
    /** Server use only. */
    public val text: String? = null,
    /** Server use only. */
    public val bcc: List<String> = emptyList(),
    /** Server use only. */
    public val replyTo: List<String> = emptyList(),
    public val tags: Map<String, String> = emptyMap(),
    public val metadata: Map<String, String> = emptyMap(),
)

/** One recipient of a message. */
public data class Recipient(
    public val id: String,
    public val address: String,
    public val kind: String,
    public val status: String,
)

/** The answer to a send: the message id and where each recipient stands. */
public data class MessageResult(
    public val id: String,
    public val status: String,
    public val mode: String,
    public val recipients: List<Recipient>,
)

/** A message with its recipients. [raw] holds every field the API returned. */
public data class Message(
    public val id: String,
    public val status: String,
    public val from: String,
    public val subject: String,
    public val templateId: String?,
    public val createdAt: String,
    public val recipients: List<Recipient>,
    public val raw: JsonObject,
)

/** A client token as minted on your server. [token] is shown only in the mint answer. */
public data class ClientTokenGrant(
    public val id: String,
    public val token: String?,
    public val mode: String,
    public val templateIds: List<String>,
    public val allowedRecipients: List<String>,
    public val allowedRecipientDomains: List<String>,
    public val maxSends: Int,
    public val sendsUsed: Int,
    public val expiresAt: Instant,
    public val metadata: Map<String, String>,
) {
    /** What to hand to your app. */
    public fun toClientToken(): ClientToken = ClientToken(requireNotNull(token) { "only the mint answer carries the token" }, expiresAt)

    override fun toString(): String = "ClientTokenGrant(id=$id, mode=$mode, maxSends=$maxSends, expiresAt=$expiresAt)"
}
