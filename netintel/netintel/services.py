"""Map domain names to well-known services and activity categories.

These are indicators, not proof: a domain lookup shows a device *contacted* a
service, not what the person was doing with it.
"""

from __future__ import annotations

# suffix → (service, category)
SERVICES: dict[str, tuple[str, str]] = {
    # streaming video
    "netflix.com": ("Netflix", "streaming"), "nflxvideo.net": ("Netflix", "streaming"), "nflxso.net": ("Netflix", "streaming"),
    "nflximg.net": ("Netflix", "streaming"), "nflxext.com": ("Netflix", "streaming"),
    "youtube.com": ("YouTube", "streaming"), "googlevideo.com": ("YouTube", "streaming"), "ytimg.com": ("YouTube", "streaming"),
    "youtubei.googleapis.com": ("YouTube", "streaming"),
    "disneyplus.com": ("Disney+", "streaming"), "dssott.com": ("Disney+", "streaming"), "bamgrid.com": ("Disney+", "streaming"),
    "primevideo.com": ("Prime Video", "streaming"), "aiv-cdn.net": ("Prime Video", "streaming"), "aiv-delivery.net": ("Prime Video", "streaming"),
    "hulu.com": ("Hulu", "streaming"), "hulustream.com": ("Hulu", "streaming"), "max.com": ("Max", "streaming"),
    "hbomax.com": ("Max", "streaming"), "tv.apple.com": ("Apple TV+", "streaming"), "hls.itunes.apple.com": ("Apple TV+", "streaming"),
    "twitch.tv": ("Twitch", "streaming"), "ttvnw.net": ("Twitch", "streaming"), "jtvnw.net": ("Twitch", "streaming"),
    "plex.tv": ("Plex", "streaming"), "plex.direct": ("Plex", "streaming"), "paramountplus.com": ("Paramount+", "streaming"),
    "peacocktv.com": ("Peacock", "streaming"), "crunchyroll.com": ("Crunchyroll", "streaming"), "vimeo.com": ("Vimeo", "streaming"),
    "bbc.co.uk": ("BBC", "streaming"), "bbci.co.uk": ("BBC iPlayer", "streaming"), "shahid.mbc.net": ("Shahid", "streaming"),
    "osn.com": ("OSN+", "streaming"),
    # music
    "spotify.com": ("Spotify", "music"), "scdn.co": ("Spotify", "music"), "spotifycdn.com": ("Spotify", "music"),
    "music.apple.com": ("Apple Music", "music"), "deezer.com": ("Deezer", "music"), "tidal.com": ("Tidal", "music"),
    "pandora.com": ("Pandora", "music"), "anghami.com": ("Anghami", "music"), "soundcloud.com": ("SoundCloud", "music"),
    # gaming
    "steampowered.com": ("Steam", "gaming"), "steamcontent.com": ("Steam", "gaming"), "steamserver.net": ("Steam", "gaming"),
    "steamstatic.com": ("Steam", "gaming"), "playstation.net": ("PlayStation Network", "gaming"), "playstation.com": ("PlayStation", "gaming"),
    "sonyentertainmentnetwork.com": ("PlayStation Network", "gaming"), "xboxlive.com": ("Xbox Live", "gaming"),
    "xbox.com": ("Xbox", "gaming"), "nintendo.net": ("Nintendo", "gaming"), "nintendo.com": ("Nintendo", "gaming"),
    "epicgames.com": ("Epic Games", "gaming"), "epicgames.dev": ("Epic Games", "gaming"), "riotgames.com": ("Riot Games", "gaming"),
    "leagueoflegends.com": ("League of Legends", "gaming"), "battle.net": ("Battle.net", "gaming"), "blizzard.com": ("Blizzard", "gaming"),
    "ea.com": ("EA", "gaming"), "roblox.com": ("Roblox", "gaming"), "rbxcdn.com": ("Roblox", "gaming"),
    "minecraft.net": ("Minecraft", "gaming"), "mojang.com": ("Minecraft", "gaming"), "supercell.com": ("Supercell", "gaming"),
    "pubg.com": ("PUBG", "gaming"), "activision.com": ("Activision", "gaming"), "callofduty.com": ("Call of Duty", "gaming"),
    "geforcenow.com": ("GeForce NOW", "gaming"),
    # conferencing / calls
    "zoom.us": ("Zoom", "conferencing"), "zoom.com": ("Zoom", "conferencing"), "teams.microsoft.com": ("Microsoft Teams", "conferencing"),
    "teams.live.com": ("Microsoft Teams", "conferencing"), "skype.com": ("Skype", "conferencing"),
    "meet.google.com": ("Google Meet", "conferencing"), "webex.com": ("Webex", "conferencing"), "facetime.apple.com": ("FaceTime", "conferencing"),
    "discord.com": ("Discord", "conferencing"), "discord.gg": ("Discord", "conferencing"), "discord.media": ("Discord", "conferencing"),
    "whatsapp.net": ("WhatsApp", "messaging"), "whatsapp.com": ("WhatsApp", "messaging"), "signal.org": ("Signal", "messaging"),
    "telegram.org": ("Telegram", "messaging"), "slack.com": ("Slack", "messaging"), "slack-edge.com": ("Slack", "messaging"),
    # cloud sync / backup
    "icloud.com": ("iCloud", "sync"), "icloud-content.com": ("iCloud", "sync"), "me.com": ("iCloud", "sync"),
    "dropbox.com": ("Dropbox", "sync"), "dropboxapi.com": ("Dropbox", "sync"), "onedrive.com": ("OneDrive", "sync"),
    "onedrive.live.com": ("OneDrive", "sync"), "sharepoint.com": ("SharePoint/OneDrive", "sync"),
    "drive.google.com": ("Google Drive", "sync"), "photos.google.com": ("Google Photos", "sync"), "box.com": ("Box", "sync"),
    "backblazeb2.com": ("Backblaze", "sync"), "backblaze.com": ("Backblaze", "sync"),
    # software updates
    "swcdn.apple.com": ("Apple software update", "updates"), "mesu.apple.com": ("Apple software update", "updates"),
    "windowsupdate.com": ("Windows Update", "updates"), "update.microsoft.com": ("Windows Update", "updates"),
    "delivery.mp.microsoft.com": ("Windows Update", "updates"), "dl.google.com": ("Google updates", "updates"),
    "gvt1.com": ("Google updates", "updates"),
    # social
    "facebook.com": ("Facebook", "social"), "fbcdn.net": ("Facebook/Instagram", "social"), "instagram.com": ("Instagram", "social"),
    "cdninstagram.com": ("Instagram", "social"), "tiktok.com": ("TikTok", "social"), "tiktokcdn.com": ("TikTok", "social"),
    "tiktokv.com": ("TikTok", "social"), "byteoversea.com": ("TikTok", "social"), "snapchat.com": ("Snapchat", "social"),
    "sc-cdn.net": ("Snapchat", "social"), "twitter.com": ("X (Twitter)", "social"), "x.com": ("X (Twitter)", "social"),
    "twimg.com": ("X (Twitter)", "social"), "reddit.com": ("Reddit", "social"), "redd.it": ("Reddit", "social"),
    "linkedin.com": ("LinkedIn", "social"), "pinterest.com": ("Pinterest", "social"),
    # cloud platforms (infrastructure many apps sit on)
    "amazonaws.com": ("Amazon Web Services", "cloud"), "cloudfront.net": ("Amazon CloudFront", "cloud"),
    "azure.com": ("Microsoft Azure", "cloud"), "windows.net": ("Microsoft Azure", "cloud"), "azureedge.net": ("Azure CDN", "cloud"),
    "googleapis.com": ("Google APIs", "cloud"), "gstatic.com": ("Google static", "cloud"), "googleusercontent.com": ("Google Cloud", "cloud"),
    "cloudflare.com": ("Cloudflare", "cloud"), "akamaiedge.net": ("Akamai CDN", "cloud"), "akamaihd.net": ("Akamai CDN", "cloud"),
    "akamaized.net": ("Akamai CDN", "cloud"), "fastly.net": ("Fastly CDN", "cloud"), "edgekey.net": ("Akamai CDN", "cloud"),
    # smart home / device clouds
    "amazonalexa.com": ("Alexa", "smart_home"), "alexa.amazon.com": ("Alexa", "smart_home"), "ring.com": ("Ring", "smart_home"),
    "nest.com": ("Google Nest", "smart_home"), "home.nest.com": ("Google Nest", "smart_home"), "tuyaus.com": ("Tuya", "smart_home"),
    "tuyaeu.com": ("Tuya", "smart_home"), "tuyacn.com": ("Tuya", "smart_home"), "meethue.com": ("Philips Hue", "smart_home"),
    "smartthings.com": ("SmartThings", "smart_home"), "wyze.com": ("Wyze", "smart_home"), "ecobee.com": ("ecobee", "smart_home"),
    "sonos.com": ("Sonos", "smart_home"), "xiaomi.com": ("Xiaomi cloud", "smart_home"), "mi.com": ("Xiaomi cloud", "smart_home"),
    "hik-connect.com": ("Hik-Connect", "smart_home"), "ezvizlife.com": ("EZVIZ", "smart_home"),
    # ads / tracking / telemetry
    "doubleclick.net": ("Google Ads", "ads"), "googlesyndication.com": ("Google Ads", "ads"), "googleadservices.com": ("Google Ads", "ads"),
    "google-analytics.com": ("Google Analytics", "ads"), "app-measurement.com": ("Firebase Analytics", "ads"),
    "scorecardresearch.com": ("comScore", "ads"), "adnxs.com": ("AppNexus", "ads"), "criteo.com": ("Criteo", "ads"),
    "appsflyer.com": ("AppsFlyer", "ads"), "adjust.com": ("Adjust", "ads"), "branch.io": ("Branch", "ads"),
    "samsungads.com": ("Samsung Ads (TV)", "ads"), "samsungacr.com": ("Samsung ACR (TV viewing data)", "ads"),
    "alphonso.tv": ("Alphonso ACR (TV viewing data)", "ads"), "vizio.com": ("Vizio", "smart_home"),
    "lgtvsdp.com": ("LG TV services", "smart_home"), "lgsmartad.com": ("LG Ads (TV)", "ads"),
    "roku.com": ("Roku", "streaming"), "telemetry.microsoft.com": ("Microsoft telemetry", "ads"),
    "events.data.microsoft.com": ("Microsoft telemetry", "ads"),
    # Apple / Google / Microsoft core (background)
    "apple.com": ("Apple services", "background"), "push.apple.com": ("Apple Push", "background"),
    "itunes.apple.com": ("App Store", "background"), "mzstatic.com": ("Apple CDN", "background"),
    "google.com": ("Google", "background"), "android.com": ("Android services", "background"),
    "microsoft.com": ("Microsoft", "background"), "live.com": ("Microsoft account", "background"),
    "office.com": ("Microsoft 365", "background"), "office365.com": ("Microsoft 365", "background"),
}

SUSPICIOUS_TLDS = {"zip", "mov", "top", "xyz", "tk", "ml", "ga", "cf", "gq", "work", "click", "country", "kim", "loan", "rest"}
SUSPICIOUS_PORTS = {
    23: "Telnet", 2323: "Telnet (alt)", 6667: "IRC", 6697: "IRC (TLS)", 4444: "common backdoor/Metasploit",
    9001: "Tor relay", 9030: "Tor directory", 1337: "commonly abused", 31337: "commonly abused", 3389: "Remote Desktop",
    5900: "VNC", 5555: "Android ADB", 25: "SMTP (outbound mail from a home device is unusual)",
}

CATEGORY_LABEL = {"streaming": "Video streaming", "music": "Music streaming", "gaming": "Gaming",
                  "conferencing": "Video/voice calls", "messaging": "Messaging", "sync": "Cloud sync / backup",
                  "updates": "Software updates", "social": "Social media", "cloud": "Cloud platform",
                  "smart_home": "Smart-home cloud", "ads": "Ads / tracking / telemetry", "background": "Background services"}


def lookup(domain: str | None) -> tuple[str | None, str | None]:
    if not domain:
        return None, None
    d = domain.lower().rstrip(".")
    parts = d.split(".")
    for i in range(len(parts) - 1):
        hit = SERVICES.get(".".join(parts[i:]))
        if hit:
            return hit
    return None, None


def entropy_suspicious(domain: str) -> bool:
    """Flags long random-looking labels (possible DGA / tunnelling). Heuristic only."""
    import math
    label = domain.split(".")[0]
    if len(label) < 16 or label.count("-") > 2:
        return False
    freq = {c: label.count(c) / len(label) for c in set(label)}
    h = -sum(p * math.log2(p) for p in freq.values())
    digits = sum(c.isdigit() for c in label) / len(label)
    return h > 3.8 and (digits > 0.2 or len(label) > 24)
