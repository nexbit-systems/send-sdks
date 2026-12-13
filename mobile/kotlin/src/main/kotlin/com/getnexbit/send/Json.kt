package com.getnexbit.send

import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

internal val json = Json { ignoreUnknownKeys = true }

/** Turns template data (maps, lists, strings, numbers, booleans, null, JSON elements) into JSON. */
internal fun toJson(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is String -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Boolean -> JsonPrimitive(v)
    is Map<*, *> -> JsonObject(v.entries.associate { (k, x) -> requireNotNull(k) { "map keys must not be null" }.toString() to toJson(x) })
    is Iterable<*> -> JsonArray(v.map { toJson(it) })
    is Array<*> -> JsonArray(v.map { toJson(it) })
    is Instant -> JsonPrimitive(v.toString())
    else -> throw IllegalArgumentException("Cannot send a ${v::class.java.name} as JSON: use maps, lists, strings, numbers and booleans.")
}

internal fun obj(vararg pairs: Pair<String, Any?>): JsonObject =
    JsonObject(pairs.filter { (_, v) -> v != null && !(v is Collection<*> && v.isEmpty()) && !(v is Map<*, *> && v.isEmpty()) }
        .associate { (k, v) -> k to toJson(v) })

internal fun JsonObject.str(k: String): String = this[k]?.let { (it as? JsonPrimitive)?.contentOrNull } ?: ""
internal fun JsonObject.strOrNull(k: String): String? = this[k]?.let { (it as? JsonPrimitive)?.contentOrNull }
internal fun JsonObject.int(k: String): Int = this[k]?.let { (it as? JsonPrimitive)?.intOrNull } ?: 0
internal fun JsonObject.strings(k: String): List<String> =
    (this[k] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()

internal fun recipients(o: JsonObject): List<Recipient> = (o["recipients"] as? JsonArray)?.map {
    val r = it.jsonObject
    Recipient(r.str("id"), r.str("address"), r.str("kind"), r.str("status"))
} ?: emptyList()

internal fun parseMessageResult(o: JsonObject): MessageResult =
    MessageResult(o.str("id"), o.str("status"), o.str("mode"), recipients(o))

internal fun parseMessage(o: JsonObject): Message =
    Message(o.str("id"), o.str("status"), o.str("from"), o.str("subject"), o.strOrNull("template_id"), o.str("created_at"), recipients(o), o)

internal fun parseGrant(o: JsonObject): ClientTokenGrant = ClientTokenGrant(
    id = o.str("id"),
    token = o.strOrNull("token"),
    mode = o.str("mode"),
    templateIds = o.strings("template_ids"),
    allowedRecipients = o.strings("allowed_recipients"),
    allowedRecipientDomains = o.strings("allowed_recipient_domains"),
    maxSends = o.int("max_sends"),
    sendsUsed = o.int("sends_used"),
    expiresAt = Instant.parse(o.str("expires_at")),
    metadata = (o["metadata"] as? JsonObject)?.mapValues { (_, v) -> v.jsonPrimitive.content } ?: emptyMap(),
)

/** A list answer's `data`. */
internal fun dataList(o: JsonObject): List<JsonObject> = o["data"]?.jsonArray?.map { it.jsonObject } ?: emptyList()
