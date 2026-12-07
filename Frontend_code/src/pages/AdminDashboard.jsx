import React, { useState, useEffect, Suspense, lazy } from 'react';
import {
  getKioskLightStatus,
  setKioskLightStatus,
} from "../utils/kioskLights";
import { 
  FaTachometerAlt,   // Dashboard
  FaPlane,           // Airline Management
  FaUserShield,      // Admin Manager
  FaCogs,            // System Config
  FaDesktop,         // Kiosk Management
  FaChartBar,        // Kiosk Status
  FaSignOutAlt       // Logout
} from 'react-icons/fa';
import { useNavigate } from "react-router-dom";

const MenageAds = lazy(() => import('./MenageAds'));
const FlightsDetails = lazy(() => import('./FlightsDetails'));
const Setteings = lazy(() => import('./setteings'));
const MaintenancePage = lazy(() => import('./MaintenancePage'));
const AddKioskPage = lazy(() => import('./AddKioskPage'));
const DeviceStatusDashboard = lazy(() => import('./DeviceStatusDashboard'));

const Maintenance = () => {
  const [activeTab, setActiveTab] = useState("dashboard");
  const [greenLightEnabled, setGreenLightEnabled] = useState(false);
  const [lightStatusLoading, setLightStatusLoading] = useState(true);
  const [lightUpdating, setLightUpdating] = useState(false);
  const [lightError, setLightError] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;

    getKioskLightStatus()
      .then(({ status }) => {
        if (active) setGreenLightEnabled(status === "working");
      })
      .catch((error) => {
        if (active) setLightError(`Could not load kiosk light status: ${error.message}`);
      })
      .finally(() => {
        if (active) setLightStatusLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleLightToggle = async () => {
    const nextEnabled = !greenLightEnabled;
    setLightUpdating(true);
    setLightError("");

    try {
      await setKioskLightStatus(nextEnabled ? "working" : "not_working");
      setGreenLightEnabled(nextEnabled);
    } catch (error) {
      setLightError(`Could not update kiosk light: ${error.message}`);
    } finally {
      setLightUpdating(false);
    }
  };

  // Check for token on component mount and when activeTab changes
  useEffect(() => {
    checkAuthentication();
  }, [activeTab]);

  const checkAuthentication = () => {
    const adminToken = localStorage.getItem("adminToken");
    
    // If no token exists, redirect to login page
    if (!adminToken && !kioskToken) {
      navigate("/");
      return false;
    }
    return true;
  };

  const handleLogout = () => {
    localStorage.removeItem("adminToken");
    navigate("/");
  };

  const handleTabChange = (tab) => {
    // Check authentication before changing tab
    if (checkAuthentication()) {
      setActiveTab(tab);
    }
  };

  // If checkAuthentication fails, the component will redirect
  // This prevents rendering the UI if no token exists
  const adminToken = localStorage.getItem("adminToken");
  const kioskToken = localStorage.getItem("kioskToken");
  
  if (!adminToken && !kioskToken) {
    // Return null or a loading indicator while redirecting
    return null;
  }

  return (
    <div className="bg-gray-300 flex">
      {/* Sidebar */}
      <aside className="fixed left-0 h-full w-20 bg-slate-800 text-white flex flex-col  py-4">
        <div>
          {/* 1️⃣ Dashboard */}
          <IconButton 
            icon={<FaTachometerAlt />} 
            isActive={activeTab === "dashboard"} 
            onClick={() => handleTabChange("dashboard")} 
          />

          {/* 2️⃣ Airline Management */}
          <IconButton 
            icon={<FaPlane />} 
            isActive={activeTab === "airlines"} 
            onClick={() => handleTabChange("airlines")} 
          />

          {/* 3️⃣ Admin / Ad Manager */}
          <IconButton 
            icon={<FaUserShield />} 
            isActive={activeTab === "adminManager"} 
            onClick={() => handleTabChange("adminManager")} 
          />

          {/* 4️⃣ System Configuration */}
          <IconButton 
            icon={<FaCogs />} 
            isActive={activeTab === "systemConfig"} 
            onClick={() => handleTabChange("systemConfig")} 
          />

          {/* 5️⃣ Kiosk Management */}
          <IconButton 
            icon={<FaDesktop />} 
            isActive={activeTab === "kioskManagement"} 
            onClick={() => handleTabChange("kioskManagement")} 
          />

          {/* 6️⃣ Kiosk Status */}
          <IconButton 
            icon={<FaChartBar />} 
            isActive={activeTab === "kioskStatus"} 
            onClick={() => handleTabChange("kioskStatus")} 
          />
           
          {/* 7️⃣ Real Time API Dashboard */}
          {/* <IconButton 
            icon={<FaChartBar />} 
            isActive={activeTab === "RealTimeApiDashboard"} 
            onClick={() => handleTabChange("RealTimeApiDashboard")} 
          /> */}
        </div>

        <div className="flex flex-col items-center space-y-4">
          <IconButton 
            icon={<FaSignOutAlt />} 
            onClick={handleLogout} 
            className="hover:bg-red-600" 
          />
        </div>
      </aside>

      {/* Main Content */}
      <main className="ml-20 bg-gray-100 min-h-screen p-6 flex-grow overflow-y-auto w-full">
        <section className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <h2 className="text-lg font-semibold text-slate-800">Kiosk indicator light</h2>
            <p className="text-sm text-slate-600" aria-live="polite">
              {lightStatusLoading
                ? "Checking light status..."
                : greenLightEnabled
                  ? "Green light is on"
                  : "Red light is on"}
            </p>
            {lightError && (
              <p className="mt-1 text-sm text-red-600" role="alert">{lightError}</p>
            )}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={greenLightEnabled}
            aria-label="Kiosk green light"
            disabled={lightStatusLoading || lightUpdating}
            onClick={handleLightToggle}
            className={`relative inline-flex h-9 w-16 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
              greenLightEnabled ? "bg-emerald-600" : "bg-red-600"
            }`}
          >
            <span
              className={`inline-block h-7 w-7 transform rounded-full bg-white transition-transform ${
                greenLightEnabled ? "translate-x-8" : "translate-x-1"
              }`}
            />
          </button>
        </section>
        <Suspense fallback={
          <div className="flex h-full w-full items-center justify-center">
            <div className="animate-spin rounded-full h-12 w-12 border-t-4 border-b-4 border-slate-800"></div>
          </div>
        }>
          {activeTab === "dashboard" && (
            <>
              <h2 className="text-2xl font-bold mb-4">Dashboard Overview</h2>
              <MaintenancePage />
            </>
          )}
          {activeTab === "airlines" && <FlightsDetails />}
          {activeTab === "adminManager" && <MenageAds />}
          {activeTab === "systemConfig" && <Setteings />}
          {activeTab === "kioskManagement" && <AddKioskPage />}
          {activeTab === "kioskStatus" && <DeviceStatusDashboard />}
        </Suspense>
      </main>
    </div>
  );
};

const IconButton = ({ icon, onClick, isActive, className = "" }) => (
  <button
    className={`flex items-center justify-center w-16 h-16 text-2xl rounded-lg transition-all duration-200
      ${isActive ? "bg-slate-700 scale-105" : "hover:bg-slate-700 hover:scale-105"} ${className}`}
    onClick={onClick}
  >
    {icon}
  </button>
);

export default Maintenance;