import React, { useEffect, useState, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import io from "socket.io-client";
import { useTranslation } from "react-i18next";

import LoadingOverlay from "../components/Homepagecomponents/LoadingOverlay";
import ScannerSection from "../components/Homepagecomponents/ScannerSection";
import ManualEntrySection from "../components/Homepagecomponents/ManualEntrySection";
import InstructionsModal from "../components/Homepagecomponents/InstructionsModal";
import Timmer from "../components/Timer.jsx";
import AssistanceFooter from "../components/Homepagecomponents/AssistanceFooter";
import AirportHeader from "../components/Homepagecomponents/AirportHeader";
import BackgroundElements from "../components/Homepagecomponents/BackgroundElements";
import { setKioskProcessingLight } from "../utils/kioskLights";

const API_URL = process.env.REACT_APP_API_URL;
const API_URL2 = process.env.REACT_APP_API_URL_KIOSK;
const API_URL3 = process.env.REACT_APP_API_URL_Camera;

const socket = io(API_URL2, {
  transports: ["websocket"],
  autoConnect: true,
});

const CAPTURE_SECONDS = 2;
const EMPTY_SCALE_BAND_KG = 1;

const EMPTY_DIMS = {
  height: 0,
  width: 0,
  length: 0,
};

const formatNumber = (value, decimals = 0) => {
  return (Number(value) || 0).toFixed(decimals);
};

const AnimatedNumber = ({ value, decimals = 0 }) => (
  <>{formatNumber(value, decimals)}</>
);

const findMatchingFlight = (details, flights) => {
  const scannedAirline = details?.airlineName?.trim().toLowerCase();
  const scannedCode = details?.airlineCode?.trim().toLowerCase();

  if (scannedCode) {
    const match = flights.find(
      (flight) => flight.code?.trim().toLowerCase() === scannedCode
    );
    if (match) return match;
  }

  if (scannedAirline) {
    const exactMatch = flights.find(
      (flight) =>
        flight.airline?.trim().toLowerCase() === scannedAirline
    );

    if (exactMatch) return exactMatch;

    const partialMatch = flights.find((flight) => {
      const airline = flight.airline?.trim().toLowerCase();

      return (
        airline &&
        (airline.includes(scannedAirline) ||
          scannedAirline.includes(airline))
      );
    });

    if (partialMatch) return partialMatch;
  }

  return null;
};

const StatusPill = ({ color = "gray", children }) => {
  const colors = {
    green: "bg-emerald-500/10 text-emerald-300 border-emerald-400/30",
    yellow: "bg-amber-500/10 text-amber-300 border-amber-400/30",
    red: "bg-red-500/10 text-red-300 border-red-400/30",
    gray: "bg-white/5 text-white/60 border-white/10",
    blue: "bg-blue-500/10 text-blue-300 border-blue-400/30",
  };

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold ${colors[color] || colors.gray
        }`}
    >
      <span className="h-2 w-2 rounded-full bg-current" />
      {children}
    </span>
  );
};

const MetricCard = ({
  title,
  value,
  unit,
  icon,
  decimals = 0,
  active = false,
}) => (
  <div
    className={`flex min-h-[170px] min-w-0 flex-col items-center justify-center rounded-2xl border p-5 text-center shadow-sm transition-colors sm:min-h-[205px] sm:p-6 xl:min-h-[250px] 2xl:min-h-[300px] ${active
        ? "border-emerald-400/50 bg-emerald-500/[0.08] shadow-sm shadow-emerald-950/20"
        : "border-slate-700/80 bg-slate-900/90"
      }`}
  >
    <span className="text-sm font-semibold text-slate-300 sm:text-base xl:text-xl 2xl:text-2xl">
      {title}
    </span>
    <div className="mt-5 flex max-w-full items-baseline justify-center gap-2">
      <span className="min-w-0 break-all text-4xl font-bold tracking-tight text-white sm:text-5xl xl:text-6xl 2xl:text-7xl">
        <AnimatedNumber value={value} decimals={decimals} />
      </span>
      <span className="text-base font-medium text-slate-400 xl:text-xl 2xl:text-2xl">{unit}</span>
    </div>
  </div>
);

const HomePage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();

  useEffect(() => {
    setKioskProcessingLight().catch((error) => {
      console.error("Failed to set the blue processing light:", error);
    });
  }, []);

  // Wizard
  const [step, setStep] = useState(1);
  const [savedMeasurement, setSavedMeasurement] = useState(null);
  const [lastGoodMeasurement, setLastGoodMeasurement] = useState(null);

  // Airline
  const [flights, setFlights] = useState([]);
  const [selectedAirline, setSelectedAirline] = useState("");
  const [activeFlight, setActiveFlight] = useState(null);

  // Scanner and application state
  const [scanning, setScanning] = useState(false);
  const [barcodeDetected, setBarcodeDetected] = useState(false);
  const [scanError, setScanError] = useState(null);
  const [showInstructions, setShowInstructions] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [loadingFlight, setLoadingFlight] = useState(null);
  const [errorModal, setErrorModal] = useState(null);
  const [saving, setSaving] = useState(false);

  // Live hardware values
  const [currentWeight, setCurrentWeight] = useState(0);
  const [volume, setVolume] = useState(0);
  const [dimensions, setDimensions] = useState(EMPTY_DIMS);
  const [objectDetected, setObjectDetected] = useState(false);
  const [weightStable, setWeightStable] = useState(false);
  const [hardwareError, setHardwareError] = useState(false);
  const [cameraError, setCameraError] = useState(false);

  // Automatic measurement capture countdown
  const [measurementLocked, setMeasurementLocked] = useState(false);
  const [measurementCountdown, setMeasurementCountdown] =
    useState(CAPTURE_SECONDS);
  const [captureMessage, setCaptureMessage] = useState("");

  const currentWeightRef = useRef(0);
  const weightStableRef = useRef(false);
  const flightsRef = useRef([]);
  const isProcessingRef = useRef(false);

  // These refs let the capture timer use the latest readings without
  // restarting whenever a new camera reading arrives.
  const measurementDataRef = useRef(null);
  const validMeasurementRef = useRef(false);
  const lockedRef = useRef(false);
  const captureStartedRef = useRef(null);

  // Guards the one-shot camera trigger — no continuous polling.
  const detectionInFlightRef = useRef(false);
  const lastFiredWeightRef = useRef(null);

  currentWeightRef.current = currentWeight;
  weightStableRef.current = weightStable;
  flightsRef.current = flights;
  isProcessingRef.current = isProcessing;
  lockedRef.current = measurementLocked;

  measurementDataRef.current = {
    weight: currentWeight,
    volume,
    dimensions: { ...dimensions },
  };

  validMeasurementRef.current =
    currentWeight > 0.1 &&
    weightStable &&
    objectDetected &&
    volume > 0 &&
    dimensions.height > 0 &&
    dimensions.width > 0 &&
    dimensions.length > 0;

  // Airline limits
  const limits = activeFlight
    ? {
      maxWeight: Number.parseFloat(activeFlight.max_weight) || 0,
      maxVolume: Number.parseFloat(activeFlight.max_volume) || 0,
    }
    : null;

  const hasLimits = Boolean(
    limits && limits.maxWeight > 0 && limits.maxVolume > 0
  );

  const isMeasureReady = Boolean(lastGoodMeasurement);

  const isValidationReady = Boolean(
    activeFlight && savedMeasurement && hasLimits && !saving
  );

  // Show live readings during measurement and the captured snapshot after lock.
  const displayWeight = measurementLocked && lastGoodMeasurement
    ? lastGoodMeasurement.weight
    : currentWeight > 0.1
      ? currentWeight
      : 0;

  const displayVolume = measurementLocked && lastGoodMeasurement
    ? lastGoodMeasurement.volume
    : objectDetected
      ? volume
      : 0;

  const displayDims = measurementLocked && lastGoodMeasurement
    ? lastGoodMeasurement.dimensions
    : objectDetected
      ? dimensions
      : EMPTY_DIMS;

  const enteredByWeight = location.state?.entryMode === "weight";
  const bagDetected = currentWeight > 0.1 || objectDetected;
  const preparingMeasurement = enteredByWeight || bagDetected;
  const showMeasurementSpinner =
    !measurementLocked &&
    preparingMeasurement;

  const getWeightStatus = (value, limit) => {
    if (!limit || value <= 0) return "gray";

    const difference = value - limit;

    if (difference <= 0) return "green";
    if (difference <= 2) return "yellow";

    return "red";
  };

  const getVolumeStatus = (value, limit) => {
    if (!limit || value <= 0) return "gray";

    const difference = value - limit;

    if (difference <= 0) return "green";
    if (difference <= 5) return "yellow";

    return "red";
  };

  const activeWeight =
    step === 1 ? displayWeight : savedMeasurement?.weight || 0;

  const activeVolume =
    step === 1 ? displayVolume : savedMeasurement?.volume || 0;

  const weightStatus = getWeightStatus(
    activeWeight,
    limits?.maxWeight
  );

  const volumeStatus = getVolumeStatus(
    activeVolume,
    limits?.maxVolume
  );

  const checkInRequired =
    hasLimits &&
    (activeWeight > limits.maxWeight ||
      activeVolume > limits.maxVolume);

  const recommendation = (() => {
    if (!activeFlight) {
      return {
        tone: "info",
        title: "Select your airline",
        description:
          "Scan your boarding pass or choose your airline to check baggage limits.",
      };
    }

    if (!hasLimits) {
      return {
        tone: "warning",
        title: "AIRLINE LIMITS UNAVAILABLE",
        description:
          "Baggage limits could not be loaded. Please verify the airline details.",
      };
    }

    if (!checkInRequired) {
      return {
        tone: "success",
        title: "CABIN BAGGAGE OK",
        description:
          "Your bag is within this airline's weight and total-size limits.",
      };
    }

    return {
      tone: "warning",
      title: "CHECK-IN BAGGAGE REQUIRED",
      description:
        "Your bag exceeds the configured cabin baggage limits. Please visit the check-in counter.",
    };
  })();

  // Load airline data
  useEffect(() => {
    let cancelled = false;

    const loadFlights = async () => {
      try {
        const response = await axios.get(`${API_URL}/api/flights`);

        if (!cancelled) {
          setFlights(Array.isArray(response.data) ? response.data : []);
          setScanError(null);
        }
      } catch {
        if (!cancelled) {
          setScanError(
            "Unable to load airline data. Please use manual entry."
          );
        }
      }
    };

    loadFlights();

    return () => {
      cancelled = true;
    };
  }, []);

  // Socket.IO scanner events
  useEffect(() => {
    const onScanStart = () => {
      if (isProcessingRef.current) return;

      setIsProcessing(true);
      setBarcodeDetected(true);
      setLoadingFlight({
        name: "Scanning...",
        logo: null,
        flight: "---",
      });
    };

    const onBarcodeData = ({ details, error }) => {
      if (error || !details) {
        setScanError(error || "Invalid boarding pass.");
        setLoadingFlight(null);
        setBarcodeDetected(false);
        setIsProcessing(false);
        return;
      }

      const matched = findMatchingFlight(
        details,
        flightsRef.current
      );

      if (!matched) {
        setErrorModal({
          show: true,
          message:
            "No matching flight details were found. Please select your airline manually.",
        });

        setLoadingFlight(null);
        setBarcodeDetected(false);
        setIsProcessing(false);
        return;
      }

      setActiveFlight({ ...matched, ...details });
      setSelectedAirline(matched.airline || "");

      setLoadingFlight({
        name: matched.airline,
        logo: matched.logo,
        flight: matched.flightNumber || "---",
      });

      setTimeout(() => {
        setLoadingFlight(null);
        setBarcodeDetected(false);
        setIsProcessing(false);
      }, 700);
    };

    const onConnect = () => {
      setSocketConnected(true);
    };

    const onConnectError = () => {
      setSocketConnected(false);
      setScanError("Scanner unavailable. Please use manual entry.");
    };

    const onDisconnect = () => {
      setSocketConnected(false);
    };

    socket.on("scan_start", onScanStart);
    socket.on("barcode_data", onBarcodeData);
    socket.on("connect", onConnect);
    socket.on("connect_error", onConnectError);
    socket.on("disconnect", onDisconnect);

    return () => {
      socket.off("scan_start", onScanStart);
      socket.off("barcode_data", onBarcodeData);
      socket.off("connect", onConnect);
      socket.off("connect_error", onConnectError);
      socket.off("disconnect", onDisconnect);
    };
  }, []);

  // Weight polling
  useEffect(() => {
    let cancelled = false;
    let stableCount = 0;
    let previousWeight = null;
    let errorCount = 0;
    let inFlight = false;

    const fetchWeight = async () => {
      if (cancelled || inFlight) return;

      inFlight = true;
      const controller = new AbortController();
      const timeoutId = setTimeout(
        () => controller.abort(),
        900
      );

      try {
        const response = await fetch(
          `${API_URL2}/api/weight?t=${Date.now()}`,
          {
            signal: controller.signal,
            cache: "no-store",
            headers: { "Cache-Control": "no-cache" },
          }
        );

        if (!response.ok) {
          throw new Error("Weight request failed");
        }

        const data = await response.json();

        if (cancelled) return;

        errorCount = 0;
        setHardwareError(false);

        if (data?.weight !== undefined) {
          const nextWeight = Number.parseFloat(data.weight) || 0;

          if (
            previousWeight !== null &&
            Math.abs(nextWeight - previousWeight) < 0.1
          ) {
            stableCount += 1;
          } else {
            stableCount = 0;
          }

          const stable = stableCount >= 3;

          setCurrentWeight(nextWeight);
          setWeightStable(stable);

          // Bag removed from the scale — reset all camera state so the
          // next placement gets a fresh one-shot capture.
          if (nextWeight < 0.1) {
            setObjectDetected(false);
            setDimensions(EMPTY_DIMS);
            setVolume(0);
            setCameraError(false);
            lastFiredWeightRef.current = null;
          }

          previousWeight = nextWeight;
        }
      } catch {
        errorCount += 1;

        if (errorCount >= 2 && !cancelled) {
          setHardwareError(true);
          setCurrentWeight(0);
          setWeightStable(false);
          previousWeight = null;
          stableCount = 0;
        }
      } finally {
        clearTimeout(timeoutId);
        inFlight = false;
      }
    };

    fetchWeight();

    const intervalId = setInterval(fetchWeight, 1000);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, []);

  // One-shot camera capture — triggered by a stable weight reading.
  // No continuous polling. Each bag placement fires exactly one request.
  useEffect(() => {
    if (measurementLocked) return;
    if (detectionInFlightRef.current) return;
    if (!weightStable) return;
    if (currentWeight <= 0.1) return;

    // Already captured for this weight (bag hasn't moved / changed)
    if (
      lastFiredWeightRef.current !== null &&
      Math.abs(lastFiredWeightRef.current - currentWeight) < 0.3
    ) {
      return;
    }

    lastFiredWeightRef.current = currentWeight;
    detectionInFlightRef.current = true;
    setCameraError(false);

    const weightAtFire = currentWeight;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 60000);

    fetch(`${API_URL3}/api/detection`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bag_id: `BAG-${Date.now()}`,
      }),
    })
      .then((response) => {
        if (!response.ok) throw new Error("Camera request failed");
        return response.json();
      })
      .then((data) => {
        // Bag lifted mid-capture — discard the result
        if (currentWeightRef.current <= 0.1) return;

        const height = Math.round(Number(data?.height_cm) || 0);
        const width = Math.round(Number(data?.width_cm) || 0);
        const length = Math.round(Number(data?.length_cm) || 0);

        if (!data?.detected || height <= 0 || width <= 0 || length <= 0) {
          // Nothing visible to the camera — not a hardware error.
          // Do not reset lastFiredWeightRef (avoids retry loop); user
          // can lift and replace the bag to trigger a new attempt.
          console.warn(
            "Camera returned no detection for weight",
            weightAtFire
          );
          return;
        }

        setDimensions({ height, width, length });
        setVolume(height + width + length);
        setObjectDetected(true);
        setCameraError(false);
      })
      .catch((err) => {
        if (currentWeightRef.current <= 0.1) return;

        if (err.name === "AbortError") {
          console.warn("Camera detection timed out");
        } else {
          console.error("Camera detection failed:", err);
        }
        setCameraError(true);
      })
      .finally(() => {
        clearTimeout(timeoutId);
        detectionInFlightRef.current = false;
      });
  }, [weightStable, currentWeight, measurementLocked, objectDetected]);

  // Capture a stable measurement after the confirmation countdown.
  // A valid reading must remain available throughout the countdown.
  useEffect(() => {
    let cancelled = false;

    const tick = () => {
      if (cancelled || lockedRef.current) return;

      if (!validMeasurementRef.current) {
        captureStartedRef.current = null;
        setMeasurementCountdown(CAPTURE_SECONDS);
        setCaptureMessage("");
        return;
      }

      if (captureStartedRef.current === null) {
        captureStartedRef.current = Date.now();
        setMeasurementCountdown(CAPTURE_SECONDS);
      }

      const elapsed =
        (Date.now() - captureStartedRef.current) / 1000;

      const remaining = Math.max(
        0,
        CAPTURE_SECONDS - Math.floor(elapsed)
      );

      setMeasurementCountdown(remaining);

      if (elapsed < CAPTURE_SECONDS) return;

      const data = measurementDataRef.current;

      if (
        !data ||
        data.weight <= 0.1 ||
        data.volume <= 0 ||
        data.dimensions.height <= 0 ||
        data.dimensions.width <= 0 ||
        data.dimensions.length <= 0
      ) {
        captureStartedRef.current = null;
        return;
      }

      const snapshot = {
        weight: data.weight,
        volume: data.volume,
        dimensions: { ...data.dimensions },
      };

      // Lock synchronously so repeated timer ticks cannot recapture.
      lockedRef.current = true;
      setLastGoodMeasurement(snapshot);
      setMeasurementLocked(true);
      setMeasurementCountdown(0);
      setCaptureMessage(
        "Your bag measurements are confirmed. Review the details below, then continue."
      );
    };

    const timerId = setInterval(tick, 200);

    return () => {
      cancelled = true;
      clearInterval(timerId);
    };
  }, []);

  // Automatically return to the ad screen when a scale-started session is empty.
  useEffect(() => {
    if (
      location.state?.entryMode === "weight" &&
      weightStable &&
      currentWeight >= -EMPTY_SCALE_BAND_KG &&
      currentWeight <= EMPTY_SCALE_BAND_KG
    ) {
      navigate("/ad_player", { replace: true });
    }
  }, [currentWeight, location.state, navigate, weightStable]);

  // Actions
  const handleScanButton = () => {
    if (!socketConnected) {
      setScanError("Scanner not ready. Please use manual entry.");
      return;
    }

    if (isProcessing) return;

    setScanError(null);
    setScanning(true);
    socket.emit("trigger_scan");

    setTimeout(() => setScanning(false), 2000);
  };

  const handleManualEntry = (airline = selectedAirline) => {
    if (!airline) {
      setScanError("Please select an airline first.");
      return;
    }

    const match = flights.find(
      (flight) => flight.airline === airline
    );

    if (!match) {
      setScanError("Invalid airline selection.");
      return;
    }

    setActiveFlight({
      ...match,
      origin: "",
      destination: "",
      flightNumber: "---",
    });

    setSelectedAirline(airline);
    setScanError(null);
  };

  const handleResetFlow = () => {
    captureStartedRef.current = null;
    lockedRef.current = false;
    detectionInFlightRef.current = false;
    lastFiredWeightRef.current = null;

    setStep(1);
    setSavedMeasurement(null);
    setLastGoodMeasurement(null);
    setMeasurementLocked(false);
    setMeasurementCountdown(CAPTURE_SECONDS);
    setCaptureMessage("");

    setObjectDetected(false);
    setDimensions(EMPTY_DIMS);
    setVolume(0);
    setCameraError(false);

    setActiveFlight(null);
    setSelectedAirline("");
    setScanError(null);
    setErrorModal(null);
  };

  const handleContinueToAirlineCheck = () => {
    if (!lastGoodMeasurement) return;

    setSavedMeasurement({
      ...lastGoodMeasurement,
      dimensions: { ...lastGoodMeasurement.dimensions },
    });
    setStep(2);
    setScanError(null);
  };

  const handleCompleteCheck = async () => {
    if (!isValidationReady) return;

    setSaving(true);

    const payload = {
      airline: activeFlight.airline,
      origin: activeFlight.origin || "",
      destination: activeFlight.destination || "",
      weight: savedMeasurement.weight,
      height: savedMeasurement.dimensions.height,
      width: savedMeasurement.dimensions.width,
      length: savedMeasurement.dimensions.length,
      volume: savedMeasurement.volume,
      status: {
        weight:
          savedMeasurement.weight <= limits.maxWeight
            ? "ok"
            : "over",
        volume:
          savedMeasurement.volume <= limits.maxVolume
            ? "ok"
            : "over",
      },
    };

    try {
      const response = await fetch(
        `${API_URL}/api/baggage/save-check`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );

      if (!response.ok) {
        throw new Error("Failed to save baggage check");
      }

      navigate("/ad_player");
    } catch {
      setErrorModal({
        show: true,
        message:
          "Failed to save baggage check. Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-slate-950 text-white">
      <BackgroundElements />

      {loadingFlight && (
        <LoadingOverlay loadingFlight={loadingFlight} />
      )}

      {/* HEADER */}
      <header className="relative z-10 flex shrink-0 items-center justify-between border-b border-white/10 bg-slate-900 px-4 py-4 sm:px-8 xl:py-5 2xl:px-12 2xl:py-6">
        <div className="flex w-1/3 items-center justify-start">
          <img
            src="/images/BIAL.jpg"
            alt="BIAL"
            className="h-12 max-w-full rounded object-contain sm:h-16 xl:h-20 2xl:h-24"
          />
        </div>

        <div className="flex w-1/3 justify-center text-center">
          <span className="text-sm font-bold tracking-widest text-slate-200 sm:text-base xl:text-2xl 2xl:text-3xl">
            SELF BAGGAGE DROP
          </span>
        </div>

        <div className="flex w-1/3 items-center justify-end">
          <img
            src="/images/swathi.png"
            alt="Swathi"
            className="h-12 max-w-full rounded object-contain sm:h-16 xl:h-20 2xl:h-24"
          />
        </div>
      </header>

      {/* STEP INDICATOR */}
      <div className="relative z-10 flex shrink-0 items-center justify-center gap-3 border-b border-white/10 bg-slate-900/80 px-3 py-3 sm:gap-6 xl:py-4">
        <div
          className={`flex items-center gap-2 text-xs font-bold sm:text-sm xl:text-lg ${step === 1 ? "text-blue-400" : "text-emerald-400"
            }`}
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-500/20">
            {measurementLocked ? "✓" : "1"}
          </span>
          MEASURE BAG
        </div>

        <div className="h-px w-8 bg-white/20 sm:w-16" />

        <div
          className={`flex items-center gap-2 text-xs font-bold sm:text-sm xl:text-lg ${step === 2 ? "text-blue-400" : "text-slate-500"
            }`}
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10">
            2
          </span>
          VERIFY AIRLINE
        </div>
      </div>

      <main className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* STEP 1: MEASUREMENT */}
        {step === 1 && (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-slate-950">
            {/* VIDEO / INSTRUCTIONS */}
            <section className="relative flex h-[34vh] min-h-[240px] max-h-[860px] shrink-0 items-center justify-center overflow-hidden border-b border-slate-700 bg-black">
              <video
                src="/bag_process.mp4"
                autoPlay
                loop
                muted
                playsInline
                className="h-full w-full object-contain"
              />

              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/10 bg-black/70 px-4 py-2 text-xs font-semibold text-white sm:text-sm">
                Place your bag on the weighing platform
              </div>
            </section>

            {/* AIRPORT HEADER */}
            <section className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-slate-900 px-4 py-3 sm:px-8">
              <div className="text-sm text-slate-300">
                <Timmer />
              </div>

              <div className="flex-1 text-center">
                <AirportHeader />
              </div>

              <StatusPill color={hardwareError || cameraError ? "red" : "green"}>
                {hardwareError || cameraError ? "Hardware issue" : "System monitoring"}
              </StatusPill>
            </section>

            <section className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 py-5 sm:gap-6 sm:px-6 sm:py-6 lg:py-8 xl:gap-7">
              {/* INSTRUCTIONS */}
              <div className="flex flex-col items-center justify-center gap-3 text-center">
                <div>
                  <h1 className="text-xl font-bold sm:text-2xl">
                    Baggage Measurement
                  </h1>
                  <p className="mt-1 text-sm text-slate-400">
                    Keep the bag still while we measure it.
                  </p>
                </div>

                <StatusPill
                  color={
                    measurementLocked
                      ? "green"
                      : validMeasurementRef.current || bagDetected
                        ? "blue"
                        : "gray"
                  }
                >
                  {measurementLocked
                    ? "Measurement locked"
                    : validMeasurementRef.current
                      ? "Confirming measurement"
                      : bagDetected
                        ? "Measuring bag"
                        : enteredByWeight
                          ? "Preparing measurement"
                          : "Waiting for bag"}
                </StatusPill>
              </div>

              {/* METRIC CARDS */}
              <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2 xl:gap-6">
                <MetricCard
                  title="Baggage Weight"
                  value={displayWeight}
                  unit="kg"
                  icon=""
                  decimals={2}
                  active={measurementLocked}
                />

                <MetricCard
                  title="Total Size"
                  value={displayVolume}
                  unit="cm"
                  icon=""
                  decimals={0}
                  active={measurementLocked}
                />
              </div>

              {/* DIMENSIONS */}
              <div className="mx-auto w-full max-w-5xl rounded-2xl border border-slate-700/80 bg-slate-900/90 p-6 shadow-sm sm:p-8 xl:p-10">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold sm:text-lg">
                      Bag Dimensions
                    </h2>
                    <p className="mt-1 text-xs text-slate-400 sm:text-sm">
                      Length × Width × Height
                    </p>
                  </div>

                  {measurementLocked && (
                    <StatusPill color="green">
                      Saved snapshot
                    </StatusPill>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 sm:gap-5 xl:gap-6">
                  {[
                    {
                      label: "Length",
                      value: displayDims.length,
                    },
                    {
                      label: "Width",
                      value: displayDims.width,
                    },
                    {
                      label: "Height",
                      value: displayDims.height,
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border border-slate-700/70 bg-slate-950/70 p-4 text-center sm:p-7 xl:p-9"
                    >
                      <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 sm:text-sm xl:text-lg">
                        {item.label}
                      </p>

                      <p className="mt-2 break-all text-2xl font-bold text-white sm:text-4xl xl:text-5xl 2xl:text-6xl">
                        {formatNumber(item.value)}
                        <span className="ml-1 text-sm font-medium text-slate-400">
                          cm
                        </span>
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* COUNTDOWN / CAPTURE STATUS */}
              <div
                className={`mx-auto w-full max-w-5xl rounded-2xl border p-6 shadow-sm sm:p-8 ${measurementLocked
                    ? "border-emerald-400/30 bg-emerald-500/[0.08]"
                    : "border-blue-400/20 bg-blue-500/[0.06]"
                  }`}
              >
                {measurementLocked ? (
                  <div className="flex w-full flex-col items-center justify-center text-center">
                    <h3 className="font-bold text-emerald-300">
                      Measurements confirmed
                    </h3>

                    <p className="mt-1 text-sm text-slate-300">
                      {captureMessage ||
                        "Your measurements are ready. Review the result to continue."}
                    </p>
                  </div>
                ) : (
                  <div className="flex items-center gap-4">
                    <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
                      {showMeasurementSpinner && (
                        <span
                          className="absolute inset-0 animate-spin rounded-full border-4 border-blue-400/20 border-t-blue-400"
                          aria-hidden="true"
                        />
                      )}
                      <span className="text-xl font-bold text-blue-300">
                        {validMeasurementRef.current
                          ? measurementCountdown
                          : "—"}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <h3 className="font-bold text-white">
                        {validMeasurementRef.current
                          ? "Confirming your measurement"
                          : bagDetected
                            ? "Measuring your bag"
                            : enteredByWeight
                              ? "Preparing your measurement"
                                : "Waiting for your bag"}
                      </h3>

                      <p className="mt-1 text-sm text-slate-400">
                        {validMeasurementRef.current
                          ? "Keep the bag still while we confirm its weight and dimensions."
                          : bagDetected
                            ? "We are measuring the weight and dimensions. Keep the bag still."
                            : enteredByWeight
                              ? "Your bag is on the scale. We are detecting its dimensions."
                                : "Place the bag on the scale. Weight and dimensions will appear after confirmation."}
                      </p>

                      {(bagDetected || validMeasurementRef.current) &&
                        !measurementLocked && (
                          <p className="mt-3 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-center text-base font-bold text-amber-200 sm:text-lg">
                            Please do not intervene while measurement is in process.
                          </p>
                        )}

                      {validMeasurementRef.current && (
                        <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-blue-400 transition-all duration-200"
                            style={{
                              width: `${((CAPTURE_SECONDS -
                                  measurementCountdown) /
                                  CAPTURE_SECONDS) *
                                100
                                }%`,
                            }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {(hardwareError || cameraError) && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-400/20 bg-red-500/10 p-3 text-sm text-red-200"
                >
                  Hardware readings are unavailable or delayed. Check the
                  scale, camera, and API connections before proceeding.
                </div>
              )}

              <p className="mx-auto w-full max-w-5xl rounded-xl border border-white/10 bg-slate-900/80 px-5 py-4 text-center text-sm font-medium leading-6 text-slate-300 sm:text-base">
                <span className="font-bold text-white">Disclaimer:</span>{" "}
                Final baggage acceptance and verification will be carried out
                by the respective airline.
              </p>

              {/* ACTIONS */}
              <div className="mt-auto flex flex-wrap items-center justify-center gap-3 pb-2">
                {measurementLocked && (
                  <button
                    type="button"
                    onClick={handleResetFlow}
                    className="w-fit rounded-xl border border-white/15 bg-white/5 px-6 py-4 font-bold text-white transition hover:bg-white/10"
                  >
                    Remeasure Bag
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleContinueToAirlineCheck}
                  disabled={!isMeasureReady}
                  className={`w-fit max-w-full rounded-xl px-6 py-4 text-base font-bold transition sm:text-lg ${isMeasureReady
                      ? "bg-blue-600 text-white shadow-lg shadow-blue-900/30 hover:bg-blue-500"
                      : "cursor-not-allowed bg-white/5 text-white/30"
                    }`}
                >
                  {isMeasureReady
                    ? "Continue to airline check"
                    : "Waiting for measurement..."}
                </button>
              </div>
            </section>
          </div>
        )}

        {/* STEP 2: AIRLINE VERIFICATION */}
        {step === 2 && savedMeasurement && (
          <div className="flex min-h-0 flex-1 flex-col gap-20 overflow-y-auto bg-slate-950 px-10">
            <section className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 p-4 sm:p-6 lg:p-7 2xl:max-w-[1800px]">
              <div className="grid grid-cols-[auto_1fr_auto] items-center gap-3">
                <Timmer inline />
                <div className="text-center">
                  <h1 className="text-2xl font-bold sm:text-3xl">
                    Airline Verification
                  </h1>
                  <p className="mt-1 text-sm text-slate-400">
                    Review your bag and airline allowance.
                  </p>
                </div>
                <div aria-hidden="true" className="h-16 w-16 sm:h-20 sm:w-20" />
              </div>

              {/* MEASUREMENTS AND AIRLINE ALLOWANCES */}
              <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-sm sm:p-6">
                <div className="mb-6 text-center">
                  <h2 className="text-xl font-bold text-white sm:text-2xl">
                    Your bag measurements
                  </h2>
                  <p className="mt-1 text-sm text-slate-400">
                    Total size is length + width + height.
                  </p>
                </div>

                <div className="mx-auto grid w-full max-w-[1400px] grid-cols-1 justify-items-center gap-6 sm:grid-cols-2 xl:gap-10">
                  {[
                    {
                      label: "BAGGAGE WEIGHT",
                      value: savedMeasurement.weight,
                      unit: "kg",
                      limit: limits?.maxWeight,
                      status: weightStatus,
                      threshold: "Green at or below limit · Yellow up to 2 kg over · Red above 2 kg over",
                      decimals: 2,
                    },
                    {
                      label: "TOTAL BAG SIZE",
                      value: savedMeasurement.volume,
                      unit: "cm",
                      limit: limits?.maxVolume,
                      status: volumeStatus,
                      threshold: "Green at or below limit · Yellow up to 5 cm over · Red above 5 cm over",
                      decimals: 0,
                    },
                  ].map((metric) => {
                    const statusClasses =
                      metric.status === "green"
                        ? "border-emerald-400/50 bg-emerald-950/30"
                        : metric.status === "yellow"
                          ? "border-amber-400/60 bg-amber-950/30"
                          : metric.status === "red"
                            ? "border-rose-400/60 bg-rose-950/30"
                            : "border-slate-700 bg-slate-800/80";
                    const progressClasses =
                      metric.status === "green"
                        ? "bg-emerald-400"
                        : metric.status === "yellow"
                          ? "bg-amber-400"
                          : metric.status === "red"
                            ? "bg-rose-400"
                            : "bg-slate-500";

                    return (
                      <div
                        key={metric.label}
                        className={`flex min-h-[300px] w-full max-w-[620px] min-w-0 flex-col justify-between rounded-2xl border p-7 text-center sm:min-h-[350px] sm:p-9 2xl:min-h-[380px] 2xl:p-12 ${statusClasses}`}
                      >
                        <div>
                          <div className="flex flex-col items-center justify-center gap-3">
                            <h3 className="text-lg font-bold tracking-wide text-slate-200 sm:text-xl 2xl:text-2xl">
                              {metric.label}
                            </h3>
                            {activeFlight && hasLimits && (
                              <StatusPill color={metric.status}>
                                {metric.status === "yellow"
                                  ? "Near limit"
                                  : metric.status === "green"
                                    ? "Within limit"
                                    : "Over limit"}
                              </StatusPill>
                            )}
                          </div>
                          <p className="mt-6 flex items-baseline justify-center gap-3">
                            <span className="text-5xl font-black tabular-nums text-white sm:text-6xl 2xl:text-7xl">
                              {formatNumber(metric.value, metric.decimals)}
                            </span>
                            <span className="text-lg font-semibold text-slate-300 sm:text-xl 2xl:text-2xl">
                              {metric.unit}
                            </span>
                          </p>
                        </div>
                        <div className="border-t border-white/10 pt-4">
                          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-base">
                            <span className="text-slate-400 2xl:text-lg">
                              {activeFlight && hasLimits
                                ? "Airline limit"
                                : activeFlight
                                  ? "Airline limit unavailable"
                                  : "Select an airline for the limit"}
                            </span>
                            <span className="font-bold tabular-nums text-white 2xl:text-lg">
                              {activeFlight && hasLimits
                                ? `${formatNumber(metric.limit, metric.decimals)} ${metric.unit}`
                                : "—"}
                            </span>
                          </div>
                          {activeFlight && hasLimits && (
                            <>
                              <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-700">
                                <div
                                  className={`h-full rounded-full ${progressClasses}`}
                                  style={{
                                    width: `${Math.min(
                                      100,
                                      (metric.value / metric.limit) * 100
                                    )}%`,
                                  }}
                                />
                              </div>
                              <p className="mt-2 text-sm text-slate-400 2xl:text-base">
                                {metric.threshold}
                              </p>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="mx-auto mt-6 w-full max-w-[1400px] rounded-2xl border border-slate-700/80 bg-slate-950/60 p-7 sm:p-10 2xl:p-12">
                  <div className="text-center">
                    <h3 className="text-xl font-bold text-white sm:text-2xl 2xl:text-3xl">Individual dimensions</h3>
                    <p className="mt-1 text-sm text-slate-400">
                      Length + width + height = total size
                    </p>
                  </div>
                  <div className="mx-auto mt-6 grid max-w-6xl grid-cols-3 gap-3 sm:gap-5 2xl:gap-7">
                    {[
                      { label: "Length", value: savedMeasurement.dimensions.length },
                      { label: "Width", value: savedMeasurement.dimensions.width },
                      { label: "Height", value: savedMeasurement.dimensions.height },
                    ].map((dimension) => (
                      <div
                        key={dimension.label}
                        className="rounded-xl border border-slate-700/70 bg-slate-900 p-6 text-center sm:p-9 2xl:p-12"
                      >
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400 sm:text-sm 2xl:text-lg">
                          {dimension.label}
                        </p>
                        <p className="mt-3 text-3xl font-bold tabular-nums text-white sm:text-4xl 2xl:text-5xl">
                          {formatNumber(dimension.value)}{" "}
                          <span className="text-base font-medium text-slate-400 sm:text-lg 2xl:text-xl">cm</span>
                        </p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-4 text-center text-base font-semibold tabular-nums text-blue-200 sm:text-lg">
                    {formatNumber(savedMeasurement.dimensions.length)} +{" "}
                    {formatNumber(savedMeasurement.dimensions.width)} +{" "}
                    {formatNumber(savedMeasurement.dimensions.height)} ={" "}
                    {formatNumber(savedMeasurement.volume)} cm
                  </p>
                </div>
              </section>

              <p className="mx-auto w-full max-w-[900px] rounded-xl border border-white/10 bg-slate-900/80 px-6 py-5 text-center text-sm font-medium leading-6 text-slate-300 sm:text-base">
                <span className="font-bold text-white">Disclaimer:</span>{" "}
                Final baggage acceptance and verification will be carried out
                by the respective airline.
              </p>

              <div
                role={activeFlight && hasLimits ? "status" : "note"}
                className={`mx-auto w-fit max-w-full rounded-2xl border px-7 py-6 text-center sm:max-w-4xl sm:px-12 sm:py-8 ${
                  activeFlight && hasLimits
                    ? checkInRequired
                      ? "border-rose-400/50 bg-gradient-to-r from-rose-950/90 to-amber-950/50"
                      : "border-emerald-400/50 bg-gradient-to-r from-emerald-950/90 to-teal-950/50"
                    : "border-blue-400/25 bg-blue-500/[0.08]"
                }`}
              >
                <p
                  className={`text-xl font-black tracking-wide sm:text-2xl ${
                    activeFlight && hasLimits
                      ? checkInRequired
                        ? "text-rose-200"
                        : "text-emerald-200"
                      : "text-blue-200"
                  }`}
                >
                  {activeFlight && hasLimits
                    ? recommendation.title
                    : activeFlight
                      ? "AIRLINE LIMITS UNAVAILABLE"
                      : "SELECT AN AIRLINE TO SEE YOUR BAGGAGE RESULT"}
                </p>
                <p className="mx-auto mt-2 max-w-2xl text-sm leading-6 text-slate-200 sm:text-base">
                  {activeFlight && hasLimits
                    ? recommendation.description
                    : activeFlight
                      ? "We could not load this airline's baggage allowance. Please select another airline or ask airport staff for help."
                      : "Scan your boarding pass or choose an airline below. We will show whether your bag can go in the cabin or must be checked in."}
                </p>
                {activeFlight && hasLimits && (
                  <span
                    className={`mt-3 inline-flex rounded-full border px-4 py-2 text-sm font-bold ${
                      checkInRequired
                        ? "border-rose-300/30 bg-rose-400/15 text-rose-100"
                        : "border-emerald-300/30 bg-emerald-400/15 text-emerald-100"
                    }`}
                  >
                    {checkInRequired ? "PLEASE CHECK IN THIS BAG" : "READY FOR CABIN"}
                  </span>
                )}
              </div>

              {scanError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-400/20 bg-red-500/10 p-4 text-sm text-red-200"
                >
                  {scanError}
                </div>
              )}

              {/* SCANNER AND MANUAL AIRLINE SELECTION */}
              <div className="grid grid-cols-1 items-stretch mt-20 gap-4 lg:grid-cols-2">
                <div className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-slate-900 p-3 sm:p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="font-bold text-white">
                      Scan Boarding Pass
                    </h2>

                    <div>
                      <StatusPill color={socketConnected ? "green" : "red"}>
                        {socketConnected
                          ? "Scanner connected"
                          : "Scanner disconnected"}
                      </StatusPill>
                    </div>
                  </div>
                  <ScannerSection
                    scanning={scanning}
                    barcodeDetected={barcodeDetected}
                    onScan={handleScanButton}
                    onShowInstructions={() =>
                      setShowInstructions((previous) => !previous)
                    }
                  />
                </div>

                <div className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-slate-900 p-3 sm:p-4">
                  <h2 className="mb-3 font-bold text-white">
                    Select Airline Manually
                  </h2>

                  <ManualEntrySection
                    flights={flights}
                    selectedAirline={selectedAirline}
                    setSelectedAirline={setSelectedAirline}
                    onManualEntry={handleManualEntry}
                    t={t}
                  />
                </div>
              </div>

              {/* COMPLETE CHECK */}
              <div className="sticky bottom-0 z-20 -mx-4 mt-auto flex flex-wrap items-center justify-end gap-3 border-t border-white/10 bg-slate-950/95 px-4 py-3 shadow-[0_-12px_24px_rgba(2,6,23,0.7)] backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-7 lg:px-7">
                <button
                  type="button"
                  onClick={handleResetFlow}
                  className="min-h-12 w-fit whitespace-nowrap rounded-xl border border-white/15 bg-white/5 px-5 py-3 text-sm font-bold text-white transition hover:bg-white/10 sm:text-base"
                >
                  Remeasure Bag
                </button>
                <button
                  type="button"
                  onClick={handleCompleteCheck}
                  disabled={!isValidationReady}
                  className={`min-h-12 w-fit whitespace-nowrap rounded-xl px-5 py-3 text-sm font-bold transition sm:text-base ${isValidationReady
                      ? "bg-blue-600 text-white hover:bg-blue-500"
                      : "cursor-not-allowed bg-white/5 text-white/30"
                    }`}
                >
                  {saving
                    ? "Saving baggage check..."
                    : t("Complete_Check") || "Complete Check"}
                </button>
              </div>
            </section>
          </div>
        )}
      </main>

      <div className="relative z-10 shrink-0">
        <AssistanceFooter />
      </div>

      {/* INSTRUCTIONS MODAL */}
      {showInstructions && (
        <InstructionsModal
          onClose={() => setShowInstructions(false)}
        />
      )}

      {/* ERROR MODAL */}
      {errorModal?.show && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="error-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <h2
                id="error-title"
                className="text-xl font-bold text-white"
              >
                Notice
              </h2>

              <button
                type="button"
                onClick={() => setErrorModal(null)}
                className="rounded-lg px-3 py-1 text-xl text-slate-400 hover:bg-white/10 hover:text-white"
                aria-label="Close dialog"
              >
                ×
              </button>
            </div>

            <p className="mt-4 text-sm leading-6 text-slate-300">
              {errorModal.message}
            </p>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setErrorModal(null)}
                className="rounded-xl bg-blue-600 px-6 py-3 font-bold text-white hover:bg-blue-500"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default HomePage;