
require("dotenv").config();
const express = require("express");
const ModbusRTU = require("modbus-serial");
const cors = require("cors");

const app = express();
const router = express.Router();

app.use(cors());
app.use(express.json());

const PORT = Number(process.env.LED_PORT || 5001);

// Modbus configuration
const MODBUS_HOST = process.env.MODBUS_HOST || "192.168.0.2";
const MODBUS_PORT = Number(process.env.MODBUS_PORT || 502);
const MODBUS_SLAVE_ID = Number(process.env.MODBUS_SLAVE_ID || 1);

// LED coil mapping
// Red = Coil 0
// Green = Coil 1
// Blue = Coil 2

const STATUS_COILS = {
    not_working: [true, false, false],
    working: [false, true, false],
    in_progress: [false, false, true]
};

// Current status
let currentStatus = "not_working";

// Modbus client
const client = new ModbusRTU();

let modbusConnected = false;

// Blinking variables
let blinking = false;
let blinkingTimer = null;
let blinkOn = false;

// Prevent overlapping Modbus operations
let modbusQueue = Promise.resolve();

function runModbusOperation(operation) {
    const task = modbusQueue.then(operation);
    modbusQueue = task.catch(() => {});
    return task;
}

// Connect to Modbus
async function connectModbus() {
    if (modbusConnected) return;

    try {
        await client.connectTCP(MODBUS_HOST, {
            port: MODBUS_PORT
        });

        client.setID(MODBUS_SLAVE_ID);
        modbusConnected = true;

        console.log("Modbus connected successfully");

    } catch (error) {
        modbusConnected = false;
        throw error;
    }
}

// Set LED coils
async function setLedCoils(red, green, blue) {
    return runModbusOperation(async () => {
        await connectModbus();

        try {
            const result = await client.writeCoils(0, [
                red,
                green,
                blue
            ]);

            // modbus-serial returns a response object.
            // It does not provide result.isError().

            if (!result || result.address !== 0) {
                throw new Error(
                    "Invalid Modbus write response"
                );
            }

            console.log(
                `LED Status: Red=${red}, Green=${green}, Blue=${blue}`
            );

            return true;

        } catch (error) {
            modbusConnected = false;

            try {
                client.close(() => {});
            } catch (closeError) {
                console.error("Modbus close error:", closeError.message);
            }

            throw error;
        }
    });
}

// Stop blue LED blinking
function stopBlinking() {
    blinking = false;
    blinkOn = false;

    if (blinkingTimer) {
        clearInterval(blinkingTimer);
        blinkingTimer = null;
    }
}

// Start blue LED blinking
function startBlinking() {
    if (blinking) return;

    blinking = true;
    blinkOn = true;

    blinkingTimer = setInterval(async () => {
        if (!blinking) return;

        try {
            blinkOn = !blinkOn;

            await setLedCoils(
                false,
                false,
                blinkOn
            );

        } catch (error) {
            console.error("LED blinking error:", error);
            stopBlinking();
        }

    }, 500);
}

// 1. SET KIOSK STATUS
router.post("/api/kiosk/set-status", async (req, res) => {
    try {
        const { status } = req.body;

        if (!Object.prototype.hasOwnProperty.call(
            STATUS_COILS,
            status
        )) {
            return res.status(400).json({
                success: false,
                message: "Invalid status",
                allowed_statuses: Object.keys(STATUS_COILS)
            });
        }

        stopBlinking();

        await setLedCoils(...STATUS_COILS[status]);

        currentStatus = status;

        res.json({
            success: true,
            status: currentStatus,
            blinking: false,
            message: "Kiosk status updated successfully"
        });

    } catch (error) {
        console.error("Set status error:", error);

        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

// 2. GET KIOSK STATUS
router.get("/api/kiosk/get-status", (req, res) => {
    res.json({
        success: true,
        status: currentStatus,
        blinking: blinking,
        modbusConnected: modbusConnected
    });
});

// 3. START IN-PROGRESS - BLUE LED BLINKING
router.post("/api/kiosk/start-in-progress", async (req, res) => {
    try {
        if (blinking) {
            return res.json({
                success: true,
                status: currentStatus,
                blinking: true,
                message: "Blue LED is already blinking"
            });
        }

        await setLedCoils(false, false, true);

        currentStatus = "in_progress";

        startBlinking();

        res.json({
            success: true,
            status: currentStatus,
            blinking: true,
            message: "Blue LED blinking started"
        });

    } catch (error) {
        stopBlinking();

        console.error("Start blinking error:", error);

        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

// 4. COMPLETE PRINTING - GREEN LED ON
router.post("/api/kiosk/complete-printing", async (req, res) => {
    try {
        stopBlinking();

        // Wait for pending Modbus operations
        await modbusQueue;

        await setLedCoils(false, true, false);

        currentStatus = "working";

        res.json({
            success: true,
            status: currentStatus,
            blinking: false,
            message: "Printing completed. Green LED ON"
        });

    } catch (error) {
        console.error("Complete printing error:", error);

        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

// 5. HEALTH CHECK
router.get("/api/kiosk/health", (req, res) => {
    res.json({
        success: true,
        message: "Kiosk LED API is running",
        modbusConnected: modbusConnected
    });
});

// Start server
app.use(router);

if (require.main === module) {
    app.listen(PORT, "0.0.0.0", () => {
        console.log("--------------------------------");
        console.log("Kiosk LED REST API Started");
        console.log(`Server: http://0.0.0.0:${PORT}`);
        console.log("--------------------------------");
    });
}

module.exports = {
    app,
    router,
    setLedStatus: async (status) => {
        if (!Object.prototype.hasOwnProperty.call(STATUS_COILS, status)) {
            throw new Error(`Invalid status: ${status}`);
        }

        stopBlinking();
        await setLedCoils(...STATUS_COILS[status]);
        currentStatus = status;
        return currentStatus;
    },
    stopBlinking,
    startBlinking
};
