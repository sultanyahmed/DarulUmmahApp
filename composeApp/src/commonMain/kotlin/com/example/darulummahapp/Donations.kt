package com.example.darulummahapp

import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

@Serializable
data class DonationDraft(
    val fullName: String,
    val email: String,
    val homeAddress: String,
    val postcode: String,
    val amount: Double,
    val giftAidConsent: Boolean,
    val sumUpTransactionId: String,
    val optionalNote: String? = null,
)

@Serializable
data class DonationCreateResponse(
    val donationReference: String,
    val declarationTimestamp: String? = null,
    val paymentLink: String,
)

@Serializable
private data class DonationFunctionErrorResponse(
    val error: String? = null,
    val message: String? = null,
)

private val donationsJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
}

private val donationHttpClient = HttpClient()

private const val defaultSumUpPaymentLink = "https://pay.sumup.com/b2c/Q3XVB1B0"

class DonationRepository(
    private val config: SupabaseProjectConfig = loadSupabaseProjectConfig(),
) {
    val paymentLink: String = defaultSumUpPaymentLink

    suspend fun createDonation(draft: DonationDraft): DonationCreateResponse {
        require(config.isConfigured) { "Supabase configuration is missing." }
        val functionsUrl = requireNotNull(config.functionsUrl) {
            "Supabase URL must point to a hosted Supabase project."
        }
        val response = donationHttpClient.post("${functionsUrl}/donations?action=create") {
            header("Content-Type", "application/json")
            header("apikey", config.anonKey)
            header("Authorization", "Bearer ${config.anonKey}")
            setBody(donationsJson.encodeToString(draft))
        }
        val responseBody = response.bodyAsText()

        return when (response.status.value) {
            in 200..299 -> donationsJson.decodeFromString<DonationCreateResponse>(responseBody)
            404 -> error("Donations backend is not deployed. Apply the Supabase migration and deploy the donations Edge Function.")
            else -> error(parseDonationFunctionError(responseBody) ?: "Could not save the donation record.")
        }
    }

}

private fun parseDonationFunctionError(responseBody: String): String? {
    return runCatching {
        donationsJson.decodeFromString<DonationFunctionErrorResponse>(responseBody)
    }.getOrNull()?.let { error ->
        error.error ?: error.message
    }
}
