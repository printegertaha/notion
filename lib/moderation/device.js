import crypto from "node:crypto";
import { getClientIp } from "@/lib/security/rateLimit.js";
import { DEVICE_COOKIE_NAME } from "@/lib/moderation/constants.js";

const DEVICE_KEY_REGEX = /^[a-zA-Z0-9_-]{12,96}$/;
const DEVICE_UPSERT_THROTTLE_MS = 5 * 60 * 1000;
const recentDeviceUpserts = new Map();

function parseCookieValue(cookieHeader, name) {
  if (!cookieHeader || typeof cookieHeader !== "string") return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

/**
 * Pure parser converting User-Agent (+ optional client hints) into human-readable device info.
 */
export function parseUserAgent(rawUa = "", secChPlatform = "", secChMobile = "") {
  const ua = String(rawUa || "").trim().slice(0, 400);
  const lower = ua.toLowerCase();
  const platformHint = String(secChPlatform || "").replace(/"/g, "").trim();
  const mobileHint = String(secChMobile || "").trim() === "?1";

  // 1. Device type & model
  let deviceType = "Desktop";
  let deviceModel = "جهاز كمبيوتر";

  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) {
    deviceType = "Tablet";
    if (/ipad/i.test(ua)) deviceModel = "iPad";
    else if (/sm-t|sm-x/i.test(ua)) deviceModel = "Samsung Galaxy Tab";
    else deviceModel = "جهاز لوحي";
  } else if (
    mobileHint ||
    /iphone|ipod|android.*mobile|windows phone|blackberry|opera mini|iemobile/i.test(ua)
  ) {
    deviceType = "Mobile";
    if (/iphone/i.test(ua)) {
      deviceModel = "iPhone";
    } else if (/samsung|sm-[a-z0-9]+/i.test(ua)) {
      const m = ua.match(/SM-[A-Z0-9]+/i);
      deviceModel = m ? `Samsung (${m[0].toUpperCase()})` : "Samsung Galaxy";
    } else if (/redmi|poco|mi\s\d|xiaomi/i.test(ua)) {
      const m = ua.match(/(Redmi[^;)]+|POCO[^;)]+|Xiaomi[^;)]+)/i);
      deviceModel = m ? m[0].trim().slice(0, 48) : "Xiaomi";
    } else if (/huawei|honor/i.test(ua)) {
      deviceModel = /honor/i.test(ua) ? "Honor" : "Huawei";
    } else if (/oppo|realme|cph\d+|rmx\d+/i.test(ua)) {
      deviceModel = /realme|rmx/i.test(ua) ? "Realme" : "OPPO";
    } else if (/pixel\s?\d/i.test(ua)) {
      const m = ua.match(/Pixel\s?\d+[a-z\s]*/i);
      deviceModel = m ? m[0].trim().slice(0, 32) : "Google Pixel";
    } else if (/infinix|tecno|itel/i.test(ua)) {
      const m = ua.match(/(Infinix[^;)]+|TECNO[^;)]+|itel[^;)]+)/i);
      deviceModel = m ? m[0].trim().slice(0, 40) : "Android Phone";
    } else if (/android/i.test(ua)) {
      deviceModel = "هاتف Android";
    } else {
      deviceModel = "هاتف محمول";
    }
  } else {
    if (/macintosh|mac os x/i.test(ua) || /macos/i.test(platformHint)) {
      deviceModel = "Mac";
    } else if (/windows/i.test(ua) || /windows/i.test(platformHint)) {
      deviceModel = "Windows PC";
    } else if (/cros/i.test(ua)) {
      deviceModel = "Chromebook";
    } else if (/linux/i.test(ua) || /linux/i.test(platformHint)) {
      deviceModel = "Linux PC";
    }
  }

  // 2. Operating System
  let osName = "غير معروف";
  if (/iphone|ipad|ipod/i.test(ua)) {
    const m = ua.match(/OS (\d+)[._](\d+)/i);
    osName = m ? `iOS ${m[1]}.${m[2]}` : "iOS";
  } else if (/android/i.test(ua)) {
    const m = ua.match(/Android\s+([\d.]+)/i);
    osName = m ? `Android ${m[1]}` : "Android";
  } else if (/windows nt 10\.0/i.test(ua)) {
    osName = "Windows 10/11";
  } else if (/windows nt 6\.3/i.test(ua)) {
    osName = "Windows 8.1";
  } else if (/windows nt 6\.1/i.test(ua)) {
    osName = "Windows 7";
  } else if (/windows/i.test(ua) || /windows/i.test(platformHint)) {
    osName = "Windows";
  } else if (/mac os x/i.test(ua) || /macos/i.test(platformHint)) {
    const m = ua.match(/Mac OS X (\d+)[._](\d+)/i);
    osName = m ? `macOS ${m[1]}.${m[2]}` : "macOS";
  } else if (/cros/i.test(ua)) {
    osName = "ChromeOS";
  } else if (/ubuntu/i.test(lower)) {
    osName = "Ubuntu Linux";
  } else if (/linux/i.test(lower) || /linux/i.test(platformHint)) {
    osName = "Linux";
  }

  // 3. Browser
  let browserName = "متصفح غير معروف";
  if (/edg\/|edga\/|edgios\//i.test(ua)) {
    browserName = "Edge";
  } else if (/opr\/|opera/i.test(ua)) {
    browserName = "Opera";
  } else if (/samsungbrowser\//i.test(ua)) {
    browserName = "Samsung Internet";
  } else if (/firefox\/|fxios\//i.test(ua)) {
    browserName = "Firefox";
  } else if (/chrome\/|crios\//i.test(ua)) {
    browserName = "Chrome";
  } else if (/safari\//i.test(ua) && !/chrome|crios/i.test(ua)) {
    browserName = "Safari";
  } else if (/curl\//i.test(ua)) {
    browserName = "cURL";
  }

  const deviceTypeAr =
    deviceType === "Mobile"
      ? "هاتف"
      : deviceType === "Tablet"
        ? "تابلت"
        : "كمبيوتر";

  const labelParts = [];
  if (deviceModel && deviceModel !== "جهاز كمبيوتر" && deviceModel !== "Windows PC" && deviceModel !== "Linux PC") {
    labelParts.push(deviceModel);
  }
  if (osName && osName !== "غير معروف") {
    labelParts.push(osName);
  }
  if (browserName && browserName !== "متصفح غير معروف") {
    labelParts.push(browserName);
  }

  const baseLabel = labelParts.length > 0 ? labelParts.join(" • ") : "جهاز غير محدد";
  const deviceLabel = `${baseLabel} (${deviceTypeAr})`.slice(0, 200);

  return {
    deviceType,
    deviceTypeAr,
    deviceModel: deviceModel.slice(0, 120),
    osName: osName.slice(0, 80),
    browserName: browserName.slice(0, 80),
    deviceLabel,
    userAgent: ua || null,
  };
}

/**
 * Extracts normalized device info + stable deviceKey from a Next.js Request or Headers object.
 */
export function extractDeviceInfo(requestOrHeaders) {
  const hdrs = requestOrHeaders?.headers || requestOrHeaders;
  const getHeader = (name) => {
    if (!hdrs || typeof hdrs.get !== "function") return "";
    return hdrs.get(name) || "";
  };

  const ua = getHeader("user-agent");
  const secPlatform = getHeader("sec-ch-ua-platform");
  const secMobile = getHeader("sec-ch-ua-mobile");
  const cookieHeader = getHeader("cookie");
  const headerDid = getHeader("x-nosha-device-id").trim();
  const cookieDid = parseCookieValue(cookieHeader, DEVICE_COOKIE_NAME);

  const candidateKey =
    (cookieDid && DEVICE_KEY_REGEX.test(cookieDid) && cookieDid) ||
    (headerDid && DEVICE_KEY_REGEX.test(headerDid) && headerDid) ||
    null;

  const ipAddress = requestOrHeaders?.headers
    ? getClientIp(requestOrHeaders)
    : getHeader("x-forwarded-for").split(",")[0]?.trim() ||
      getHeader("x-real-ip").trim() ||
      "unknown";

  const parsed = parseUserAgent(ua, secPlatform, secMobile);

  let deviceKey = candidateKey;
  let hasCookieDeviceKey = Boolean(cookieDid && DEVICE_KEY_REGEX.test(cookieDid));

  if (!deviceKey) {
    // Deterministic fallback fingerprint when client cookie hasn't been set yet
    const seed = `${ua}|${secPlatform}|${secMobile}|${ipAddress}`;
    const digest = crypto.createHash("sha256").update(seed).digest("hex").slice(0, 24);
    deviceKey = `fp_${digest}`;
  }

  return {
    deviceKey,
    hasCookieDeviceKey,
    ipAddress: String(ipAddress || "unknown").slice(0, 80),
    ...parsed,
  };
}

export function attachDeviceCookieIfMissing(response, deviceInfo) {
  if (!response?.cookies) return deviceInfo?.deviceKey || null;
  if (deviceInfo?.hasCookieDeviceKey && deviceInfo?.deviceKey) {
    return deviceInfo.deviceKey;
  }
  const newKey =
    deviceInfo?.deviceKey && !deviceInfo.deviceKey.startsWith("fp_")
      ? deviceInfo.deviceKey
      : crypto.randomUUID();
  response.cookies.set(DEVICE_COOKIE_NAME, newKey, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365 * 2, // 2 years
    sameSite: "lax",
    httpOnly: false,
  });
  return newKey;
}

/**
 * Records or updates the user's device in `user_device` (throttled unless `force: true`).
 * Never throws so device logging never breaks normal requests.
 */
export async function recordUserDevice(
  prisma,
  user,
  requestOrHeaders,
  { force = false, deviceInfoOverride = null } = {},
) {
  if (!prisma || !user?.id) return null;
  const info = deviceInfoOverride || extractDeviceInfo(requestOrHeaders);
  if (!info?.deviceKey) return null;

  const throttleKey = `${user.id}:${info.deviceKey}`;
  const nowMs = Date.now();
  if (!force) {
    const prev = recentDeviceUpserts.get(throttleKey);
    if (prev && nowMs - prev < DEVICE_UPSERT_THROTTLE_MS) {
      return info;
    }
  }

  recentDeviceUpserts.set(throttleKey, nowMs);
  if (recentDeviceUpserts.size > 4000) {
    const cutoff = nowMs - DEVICE_UPSERT_THROTTLE_MS;
    for (const [k, ts] of recentDeviceUpserts.entries()) {
      if (ts < cutoff) recentDeviceUpserts.delete(k);
    }
  }

  try {
    await prisma.userDevice.upsert({
      where: {
        userId_deviceKey: {
          userId: user.id,
          deviceKey: info.deviceKey,
        },
      },
      update: {
        userEmailSnapshot: user.email || null,
        userNameSnapshot: user.name || null,
        usernameSnapshot: user.username || null,
        deviceType: info.deviceType,
        deviceModel: info.deviceModel,
        osName: info.osName,
        browserName: info.browserName,
        deviceLabel: info.deviceLabel,
        userAgent: info.userAgent,
        lastIp: info.ipAddress,
        lastSeenAt: new Date(nowMs),
      },
      create: {
        userId: user.id,
        userEmailSnapshot: user.email || null,
        userNameSnapshot: user.name || null,
        usernameSnapshot: user.username || null,
        deviceKey: info.deviceKey,
        deviceType: info.deviceType,
        deviceModel: info.deviceModel,
        osName: info.osName,
        browserName: info.browserName,
        deviceLabel: info.deviceLabel,
        userAgent: info.userAgent,
        lastIp: info.ipAddress,
        firstSeenAt: new Date(nowMs),
        lastSeenAt: new Date(nowMs),
      },
    });
  } catch {
    // Non-fatal: device logging should never interrupt user flow
  }

  return info;
}

/**
 * Marks all devices ever associated with `userId` as having a prior ban so the Super Admin
 * can review and optionally ban the device(s) from Media later.
 */
export async function markUserDevicesBanned(prisma, userId) {
  if (!prisma || !userId) return null;
  const now = new Date();
  try {
    await prisma.userDevice.updateMany({
      where: { userId },
      data: {
        hadPriorBan: true,
        banCount: { increment: 1 },
        lastBannedAt: now,
      },
    });
    const latest = await prisma.userDevice.findFirst({
      where: { userId },
      orderBy: { lastSeenAt: "desc" },
      select: {
        deviceKey: true,
        deviceLabel: true,
        deviceType: true,
        deviceModel: true,
        osName: true,
        browserName: true,
        lastIp: true,
      },
    });
    return latest || null;
  } catch {
    return null;
  }
}
