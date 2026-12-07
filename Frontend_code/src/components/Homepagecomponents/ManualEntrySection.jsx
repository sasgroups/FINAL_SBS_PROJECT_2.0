import React, { useState, useRef, useEffect } from "react";

const airlineLogos = {
  "Fly91": "/images/fly91.png",
  "Akasa Air": "/images/akasa.png",
  "IndiGo": "/images/indigo.png",
  "SpiceJet": "/images/spicejet.png",
};

const normalizeAirline = (name) => name?.replace(/\s/g, '').toLowerCase();
const normalizedLogos = Object.keys(airlineLogos).reduce((acc, key) => {
  acc[normalizeAirline(key)] = airlineLogos[key];
  return acc;
}, {});

const ManualEntrySection = ({
  flights,
  selectedAirline,
  setSelectedAirline,
  onManualEntry,
  t,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(true);
  const dropdownRef = useRef(null);
  const listRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [startY, setStartY] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [dragged, setDragged] = useState(false);

  const isTouchLikePointer = (pointerType) =>
    pointerType === "touch" || pointerType === "pen";

  const handlePointerDown = (e) => {
    if (!listRef.current || !isTouchLikePointer(e.pointerType)) return;
    setIsDragging(true);
    setDragged(false);
    setStartY(e.pageY);
    setScrollTop(listRef.current.scrollTop);
    listRef.current.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e) => {
    if (!isDragging || !listRef.current || !isTouchLikePointer(e.pointerType)) return;
    const y = e.pageY;
    const walk = (y - startY) * 1.5;
    if (Math.abs(walk) > 5) setDragged(true);
    listRef.current.scrollTop = scrollTop - walk;
  };

  const handlePointerUp = (e) => {
    if (!listRef.current || !isTouchLikePointer(e.pointerType)) return;
    setIsDragging(false);
    if (listRef.current && listRef.current.hasPointerCapture(e.pointerId)) {
      listRef.current.releasePointerCapture(e.pointerId);
    }
  };

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const airlines = [...new Set((flights || []).map((f) => f.airline))];
  const selectAirline = (airline) => {
    setSelectedAirline(airline);
    setDropdownOpen(false);
    onManualEntry(airline);
  };
  const AirplaneIcon = ({ className = "w-5 h-5" }) => (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M21 14.5a1.5 1.5 0 01-1.5 1.5h-4.5l-4.5 4.5h-2l1.5-4.5H6l-1.5 2.5H2.5l1-3.5-1-3.5h2.5L6 11h4.5L9 6.5h2l4.5 4.5h4.5a1.5 1.5 0 011.5 1.5v2z" />
    </svg>
  );

  const AirlineLogo = ({ airline, className }) => {
    const [error, setError] = useState(false);
    const logo = normalizedLogos[normalizeAirline(airline)];

    if (error || !logo) {
      return <AirplaneIcon className={className} />;
    }

    return (
      <img
        src={logo}
        alt={airline}
        className={`${className} object-contain rounded-sm`}
        onError={() => setError(true)}
      />
    );
  };

  return (
    <div
      className="relative h-full min-h-[460px] flex-1 overflow-hidden rounded-3xl shadow-2xl xl:min-h-[500px]"
      style={{
        background: "rgba(255,255,255,0.06)",
        transition: "background 0.5s ease",
        border: `1px solid rgba(255,255,255,0.08)`,
      }}
    >
      <div
        className="relative flex h-full min-h-[460px] w-full flex-col p-4 xl:min-h-[500px]"
        style={{ backgroundColor: "var(--theme-cardBg)" }}
      >
        {/* Header */}
        <div
          className="mb-3 flex items-center gap-3 border-b pb-3"
          style={{ borderColor: "rgba(255,255,255,0.08)" }}
        >
          <div
            className="p-3 rounded-2xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: "rgba(255,255,255,0.1)" }}
          >
            <svg
              className="w-6 h-6 text-white"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
              />
            </svg>
          </div>
          <div>
            <h2 className="text-xl font-bold text-white drop-shadow-sm leading-tight">
              {t("manualEntry")}
            </h2>
            <p className="text-xs mt-0.5 font-medium text-white opacity-50">
              {t("alternativeMethod")} • 2 minutes
            </p>
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between pl-1">
              <label className="text-[13px] font-bold uppercase tracking-widest text-white flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-white opacity-70" />
                {t("selectAirline")}
              </label>
              {selectedAirline && (
                <span
                  className="text-xs font-bold px-2.5 py-0.5 rounded-full flex items-center gap-1.5"
                  style={{
                    backgroundColor: "rgba(255,255,255,0.12)",
                    border: "1px solid rgba(255,255,255,0.2)",
                    color: "#ffffff",
                  }}
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" />
                  </svg>
                  {t("selected")}
                </span>
              )}
            </div>

            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                onClick={() => setDropdownOpen((o) => !o)}
                className="w-full flex items-center justify-between px-4 py-3 rounded-2xl border transition-all duration-200 outline-none font-semibold text-sm cursor-pointer text-left"
                style={{
                  color: "var(--theme-font)",
                  opacity: selectedAirline ? 1 : 0.6,
                  backgroundColor: selectedAirline
                    ? "var(--theme-bg)"
                    : "rgba(255,255,255,0.04)",
                  borderColor: selectedAirline
                    ? "var(--theme-border)"
                    : "rgba(255,255,255,0.1)",
                }}
              >
                <span className="flex items-center gap-3">
                  {selectedAirline && <AirlineLogo airline={selectedAirline} className="h-10 w-10" />}
                  <span>{selectedAirline || t("chooseAirline")}</span>
                </span>
                <svg
                  className={`w-4 h-4 text-white opacity-50 transition-transform duration-200 ${dropdownOpen ? "rotate-180" : ""}`}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              {dropdownOpen && (
                <div
                  ref={listRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className="absolute left-0 right-0 mt-2 rounded-2xl"
                  style={{
                    background: "var(--theme-cardBg)",
                    border: "1px solid var(--theme-border)",
                    boxShadow: "0 20px 40px rgba(0,0,0,0.7)",
                    maxHeight: 300,
                    overflowY: "auto",
                    WebkitOverflowScrolling: "touch",
                    overscrollBehavior: "contain",
                    scrollbarWidth: "thin",
                    scrollbarColor: "rgba(255,255,255,0.4) rgba(255,255,255,0.1)",
                    touchAction: "pan-y",
                  }}
                >
                  <style>
                    {`
                      .absolute.left-0.right-0.mt-2.rounded-2xl::-webkit-scrollbar {
                        width: 4px;
                        height: 4px;
                      }
                      .absolute.left-0.right-0.mt-2.rounded-2xl::-webkit-scrollbar-track {
                        background: rgba(255,255,255,0.08);
                        border-radius: 10px;
                      }
                      .absolute.left-0.right-0.mt-2.rounded-2xl.::-webkit-scrollbar-thumb {
                        background: rgba(255,255,255,0.35);
                        border-radius: 10px;
                      }
                      .absolute.left-0.right-0.mt-2.rounded-2xl::-webkit-scrollbar-thumb:hover {
                        background: rgba(255,255,255,0.6);
                      }
                    `}
                  </style>

                  {airlines.length === 0 ? (
                    <div className="px-4 py-3 text-sm text-white opacity-40 text-center">
                      No airlines available
                    </div>
                  ) : (
                    <div
                      className="grid gap-0 p-1"
                      style={{
                        gridTemplateColumns: `repeat(${
                          airlines.length > 4 ? 2 : 1
                        }, 1fr)`,
                      }}
                    >
                      {airlines.map((airline, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={(e) => {
                            if (dragged) {
                              e.preventDefault();
                              e.stopPropagation();
                              return;
                            }
                            selectAirline(airline);
                          }}
                          className="w-full text-left px-3 py-1 text-base font-medium transition-colors duration-100 flex items-center gap-2 select-none rounded-lg"
                          style={{
                            color: "var(--theme-font)",
                            opacity: selectedAirline === airline ? 1 : 0.75,
                            backgroundColor:
                              selectedAirline === airline
                                ? "var(--theme-border)"
                                : "transparent",
                          }}
                          onMouseEnter={(e) => {
                            if (selectedAirline !== airline)
                              e.currentTarget.style.backgroundColor =
                                "rgba(255,255,255,0.06)";
                          }}
                          onMouseLeave={(e) => {
                            if (selectedAirline !== airline)
                              e.currentTarget.style.backgroundColor =
                                "transparent";
                          }}
                        >
                          <AirlineLogo airline={airline} className="h-12 w-12" />
                          <span className="flex-1 ml-2">{airline}</span>
                          {selectedAirline === airline && (
                            <svg
                              className="w-3.5 h-3.5 text-white shrink-0 opacity-80"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="3"
                                d="M5 13l4 4L19 7"
                              />
                            </svg>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

        </div>
      </div>
    </div>
  );
};

export default ManualEntrySection;