package com.example.darulummahapp

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class YouTubeParserTest {
    @Test
    fun channelVideosPageParserReadsRichItemRenderers() {
        val html = """
            <script>
                "richItemRenderer":{"content":{"lockupViewModel":{
                    "contentImage":{"thumbnailViewModel":{"image":{"sources":[{"url":"https://i.ytimg.com/vi/YKYMxJyl1fU/hqdefault.jpg"}]}}},
                    "metadata":{"lockupMetadataViewModel":{"title":{"content":"Shaykh Waleed al Mehsas | Surah Al-A'raf | Riwaayah Warsh an Nafi"}}},
                    "content":"12 days ago",
                    "watchEndpoint":{"videoId":"YKYMxJyl1fU"}
                }}}
                "richItemRenderer":{"content":{"lockupViewModel":{
                    "contentImage":{"thumbnailViewModel":{"image":{"sources":[{"url":"https://i.ytimg.com/vi/dlzN-7qZPbc/hqdefault.jpg"}]}}},
                    "metadata":{"lockupMetadataViewModel":{"title":{"content":"Qari Younus Rahman | Surah Ar - Ra'd | Riwaayah Warsh And Nafi'"}}},
                    "content":"2 weeks ago",
                    "watchEndpoint":{"videoId":"dlzN-7qZPbc"}
                }}}
            </script>
        """.trimIndent()

        val videos = parseYouTubeRecentVideosPage(html)

        assertEquals(2, videos.size)
        assertEquals("YKYMxJyl1fU", videos[0].id)
        assertEquals("Shaykh Waleed al Mehsas | Surah Al-A'raf | Riwaayah Warsh an Nafi", videos[0].title)
        assertEquals("12 days ago", videos[0].publishedDate)
        assertEquals("dlzN-7qZPbc", videos[1].id)
    }

    @Test
    fun channelVideosPageParserReadsCurrentLockupMetadataShape() {
        val html = """
            <script>
                "richItemRenderer":{"content":{"lockupViewModel":{
                    "contentImage":{"thumbnailViewModel":{"image":{"sources":[{"url":"https://i.ytimg.com/vi/8vR9T9YI8CQ/hqdefault.jpg"}]}}},
                    "rendererContext":{"commandContext":{"onTap":{"innertubeCommand":{"watchEndpoint":{"videoId":"8vR9T9YI8CQ"}}}}},
                    "metadata":{"lockupMetadataViewModel":{"title":{"content":"Shaykh Abdlullah Al Mamun | Surah Taubah"},"metadata":{"contentMetadataViewModel":{"metadataRows":[{"metadataParts":[{"text":{"content":"334 views"}},{"text":{"content":"4 days ago"}}]}]}}}},
                    "menuButton":{"buttonViewModel":{"title":{"content":"Add to queue"}}}
                }}}
            </script>
        """.trimIndent()

        val videos = parseYouTubeRecentVideosPage(html)

        assertEquals(1, videos.size)
        assertEquals("8vR9T9YI8CQ", videos[0].id)
        assertEquals("Shaykh Abdlullah Al Mamun | Surah Taubah", videos[0].title)
        assertEquals("4 days ago", videos[0].publishedDate)
    }

    @Test
    fun channelVideosPageParserReadsInitialDataJsonInOrder() {
        val html = """
            <script>var ytInitialData = {
                "contents": {
                    "richGridRenderer": {
                        "contents": [
                            {"richItemRenderer": {"content": {"lockupViewModel": {
                                "contentImage": {"thumbnailViewModel": {"image": {"sources": [{"url": "https://i.ytimg.com/vi/8vR9T9YI8CQ/hqdefault.jpg"}]}}},
                                "metadata": {"lockupMetadataViewModel": {"title": {"content": "Shaykh Abdlullah Al Mamun | Surah Taubah"}, "metadata": {"contentMetadataViewModel": {"metadataRows": [{"metadataParts": [{"text": {"content": "334 views"}}, {"text": {"content": "4 days ago"}}]}]}}}},
                                "rendererContext": {"commandContext": {"onTap": {"innertubeCommand": {"watchEndpoint": {"videoId": "8vR9T9YI8CQ"}}}}}
                            }}}},
                            {"richItemRenderer": {"content": {"lockupViewModel": {
                                "contentImage": {"thumbnailViewModel": {"image": {"sources": [{"url": "https://i.ytimg.com/vi/DfcNxIpSqnY/hqdefault.jpg"}]}}},
                                "metadata": {"lockupMetadataViewModel": {"title": {"content": "Midnight Mujawwad | Shaykh Mohammad Salem Amer"}, "metadata": {"contentMetadataViewModel": {"metadataRows": [{"metadataParts": [{"text": {"content": "91 views"}}, {"text": {"content": "7 days ago"}}]}]}}}},
                                "rendererContext": {"commandContext": {"onTap": {"innertubeCommand": {"watchEndpoint": {"videoId": "DfcNxIpSqnY"}}}}}
                            }}}}
                        ]
                    }
                }
            };</script>
        """.trimIndent()

        val videos = parseYouTubeRecentVideosPage(html)

        assertEquals(2, videos.size)
        assertEquals("8vR9T9YI8CQ", videos[0].id)
        assertEquals("Shaykh Abdlullah Al Mamun | Surah Taubah", videos[0].title)
        assertEquals("4 days ago", videos[0].publishedDate)
        assertEquals("DfcNxIpSqnY", videos[1].id)
        assertEquals("Midnight Mujawwad | Shaykh Mohammad Salem Amer", videos[1].title)
    }

    @Test
    fun channelVideosPageParserFallsBackToWatchLinks() {
        val html = """
            <script>
                "watchEndpoint":{"videoId":"DfcNxIpSqnY"}
                "metadata":{"lockupMetadataViewModel":{"title":{"content":"Midnight Mujawwad | Shaykh Mohammad Salem Amer"},"metadata":{"contentMetadataViewModel":{"metadataRows":[{"metadataParts":[{"text":{"content":"91 views"}},{"text":{"content":"8 days ago"}}]}]}}}}
            </script>
        """.trimIndent()

        val videos = parseYouTubeRecentVideosPage(html)

        assertEquals(1, videos.size)
        assertEquals("DfcNxIpSqnY", videos[0].id)
        assertEquals("Midnight Mujawwad | Shaykh Mohammad Salem Amer", videos[0].title)
        assertEquals("8 days ago", videos[0].publishedDate)
    }

    @Test
    fun liveParserReadsWatchCanonicalWhenChannelIsLive() {
        val html = """
            <html>
                <head>
                    <link rel="canonical" href="https://www.youtube.com/watch?v=live123abc">
                </head>
            </html>
        """.trimIndent()

        assertEquals("live123abc", parseYouTubeLiveVideoId(html))
    }

    @Test
    fun liveParserIgnoresChannelCanonicalWhenChannelIsOffline() {
        val html = """
            <html>
                <head>
                    <link rel="canonical" href="https://www.youtube.com/channel/UCy7hFfaw0R-z8Mpg4zwMJrA">
                </head>
            </html>
        """.trimIndent()

        assertNull(parseYouTubeLiveVideoId(html))
    }

    @Test
    fun liveParserReadsLiveVideoRenderer() {
        val html = """
            <script>
                "videoRenderer":{
                    "videoId":"liveRenderer123",
                    "thumbnailOverlays":[{"thumbnailOverlayTimeStatusRenderer":{"style":"LIVE"}}]
                }
            </script>
        """.trimIndent()

        assertEquals("liveRenderer123", parseYouTubeLiveVideoId(html))
    }
}
