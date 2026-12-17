type Connection = { saveData?: boolean; effectiveType?: string; downlink?: number; rtt?: number };

export function deferMedia(connection?: Connection, mobile = false) {
  return mobile || !!connection?.saveData ||
    ["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "") ||
    (connection?.downlink ?? Infinity) <= 2 ||
    (connection?.rtt ?? 0) >= 300;
}

export function manualMediaOnly() {
  if (typeof window === "undefined") return true;
  const { connection } = navigator as Navigator & { connection?: Connection };
  return deferMedia(connection, window.matchMedia("(max-width: 767px), (pointer: coarse)").matches);
}
