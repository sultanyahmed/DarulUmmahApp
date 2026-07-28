package com.example.darulummahapp

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class AnnouncementTest {
    @Test
    fun startLabelIncludesTheFormattedStartTime() {
        val announcement = announcement(startDate = "01/08/2026", startTime = "13:30")

        assertEquals(
            "Starts at 1:30 PM on 01/08/2026",
            announcementStartLabel(announcement),
        )
    }

    @Test
    fun linkNormalizerAddsHttpsAndRejectsInvalidLinks() {
        assertEquals(
            "https://darulummah.org.uk/register",
            normalizeAnnouncementLink("darulummah.org.uk/register"),
        )
        assertNull(normalizeAnnouncementLink("not a link"))
    }

    @Test
    fun phoneNormalizerSupportsMultipleUniqueNumbers() {
        assertEquals(
            listOf("0207 790 5166", "+44 7404 664179"),
            normalizeAnnouncementPhoneNumbers(
                "0207 790 5166, +44 7404 664179\n0207 790 5166",
            ),
        )
        assertNull(normalizeAnnouncementPhoneNumbers("123"))
    }

    @Test
    fun createdAnnouncementUsesTheStartDetailsEnteredInTheDraft() {
        val serverAnnouncement = announcement(startDate = "", startTime = "")
        val draft = AnnouncementDraft(
            title = "Event",
            description = "Details",
            linkUrl = "https://darulummah.org.uk/event",
            phoneNumbers = listOf("0207 790 5166"),
            startDate = "01/08/2026",
            startTime = "13:30",
            eventDate = "01/08/2026",
            eventTime = "17:00",
        )

        val hydratedAnnouncement = serverAnnouncement.withDraftDetails(draft)

        assertEquals("01/08/2026", hydratedAnnouncement.startDate)
        assertEquals("13:30", hydratedAnnouncement.startTime)
        assertEquals(draft.linkUrl, hydratedAnnouncement.linkUrl)
        assertEquals(draft.phoneNumbers, hydratedAnnouncement.phoneNumbers)
    }

    private fun announcement(
        startDate: String,
        startTime: String,
    ) = Announcement(
        id = "announcement-id",
        title = "Event",
        description = "Details",
        startDate = startDate,
        startTime = startTime,
        eventDate = "01/08/2026",
        eventTime = "17:00",
        createdAt = "2026-07-28T16:00:00Z",
    )
}
