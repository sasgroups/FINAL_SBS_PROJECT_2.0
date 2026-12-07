const KIOSK_API_URL =
  process.env.REACT_APP_API_URL_KIOSK ||
  process.env.REACT_APP_API_URL2 ||
  process.env.REACT_APP_API_URL;

async function requestKioskLight(path, options = {}) {
  if (!KIOSK_API_URL) {
    throw new Error("Kiosk backend URL is not configured.");
  }

  const response = await fetch(`${KIOSK_API_URL}${path}`, options);
  const result = await response.json();

  if (!response.ok || result.success === false) {
    throw new Error(result.message || `Kiosk light request failed (${response.status}).`);
  }

  return result;
}

export function getKioskLightStatus() {
  return requestKioskLight("/api/kiosk/get-status");
}

export function setKioskLightStatus(status) {
  return requestKioskLight("/api/kiosk/set-status", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
}

export function setKioskProcessingLight() {
  return setKioskLightStatus("in_progress");
}
