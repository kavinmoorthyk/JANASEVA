require("dotenv").config();

const express = require("express");
const multer = require("multer");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { createClient } = require("@supabase/supabase-js");

const app = express();

app.disable("x-powered-by");

// ==========================================
// SECURITY HEADERS
// ==========================================

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Permissions-Policy",
    "camera=(self), microphone=(), geolocation=(self)"
  );
  next();
});

// ==========================================
// ENVIRONMENT CONFIGURATION
// ==========================================

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY;

const STORAGE_BUCKET =
  process.env.SUPABASE_STORAGE_BUCKET ||
  "janaseva-attachments";

if (!JWT_SECRET || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing JWT_SECRET, SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment variables."
  );
  process.exit(1);
}

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
);

// ==========================================
// MIDDLEWARE
// ==========================================

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

app.use(express.static(path.join(__dirname, "public")));

// ==========================================
// IMAGE UPLOAD CONFIGURATION
// ==========================================

const upload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1
  },

  fileFilter: (_req, file, cb) => {
    const allowed = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (!allowed.includes(file.mimetype)) {
      return cb(
        new Error("Only JPG, PNG or WEBP images are allowed.")
      );
    }

    cb(null, true);
  }
});

// ==========================================
// STATUS AND ROLE PERMISSIONS
// ==========================================

const STATUSES = [
  "Submitted",
  "Assigned",
  "Verified",
  "In Progress",
  "Resolved"
];

const STATUS_PERMISSIONS = {
  worker: ["Verified", "In Progress"],
  official: STATUSES
};

// ==========================================
// STAFF PASSWORD HASHES
// ==========================================

const credentialHashes = {};

for (const key of [
  "OFFICIAL_PASSWORD",
  "WORKER_PASSWORD"
]) {
  if (process.env[key]) {
    credentialHashes[key] = bcrypt.hashSync(
      process.env[key],
      12
    );
  }
}

// ==========================================
// SAFE PUBLIC COMPLAINT DATA
// ==========================================

const safeIssue = (row) => ({
  id: row.id,
  title: row.title,
  category: row.category,
  description: row.description,

  latitude: row.latitude,
  longitude: row.longitude,
  address: row.address,

  severity: row.severity,
  reportCount: row.report_count,
  priorityScore: row.priority_score,

  priority: row.priority,
  status: row.status,

  imageUrl: row.image_url,

  departmentId: row.department_id,

  createdAt: row.created_at,
  updatedAt: row.updated_at,

  slaDueAt: row.sla_due_at,
  demo: row.demo
});

// ==========================================
// AUTHENTICATION
// ==========================================

function authRequired(req, res, next) {
  const token = (
    req.headers.authorization || ""
  ).replace(/^Bearer\s+/i, "");

  if (!token) {
    return res.status(401).json({
      error: "Login required."
    });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({
      error: "Session expired. Please log in again."
    });
  }
}

const requireRole = (...roles) => (req, res, next) => {
  if (
    !req.user ||
    !roles.includes(req.user.role)
  ) {
    return res.status(403).json({
      error: "You do not have permission for this action."
    });
  }

  next();
};

// ==========================================
// DISTANCE CALCULATION
// ==========================================

const distanceMeters = (aLat, aLon, bLat, bLon) => {
  const rad = n => n * Math.PI / 180;

  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);

  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(aLat)) *
    Math.cos(rad(bLat)) *
    Math.sin(dLon / 2) ** 2;

  return (
    6371000 *
    2 *
    Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))
  );
};

// ==========================================
// PRIORITY CALCULATION
// ==========================================

const priorityScore = (
  severity,
  reports,
  ageHours = 0
) =>
  Math.round(
    0.55 * severity +
    0.25 * Math.min(100, reports * 25) +
    0.20 * Math.min(100, ageHours * 2)
  );

const priorityLabel = score =>
  score >= 85 ? "Critical" :
  score >= 70 ? "High" :
  score >= 40 ? "Medium" :
  "Low";

// ==========================================
// COMPLAINT HISTORY
// ==========================================

async function logHistory(
  issueId,
  oldStatus,
  newStatus,
  actor,
  note
) {
  const { error } = await supabase
    .from("complaint_history")
    .insert({
      issue_id: issueId,
      old_status: oldStatus,
      new_status: newStatus,
      actor_username: actor.username,
      actor_role: actor.role,
      note: note || null
    });

  if (error) throw error;
}

// ==========================================
// UPLOAD IMAGE TO SUPABASE STORAGE
// ==========================================

async function uploadImage(file) {
  if (!file) {
    throw new Error("A complaint photo is required.");
  }

  const ext =
    file.mimetype === "image/png" ? "png" :
    file.mimetype === "image/webp" ? "webp" :
    "jpg";

  const objectPath =
    `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;

  const { error } = await supabase
    .storage
    .from(STORAGE_BUCKET)
    .upload(
      objectPath,
      file.buffer,
      {
        contentType: file.mimetype,
        upsert: false
      }
    );

  if (error) throw error;

  const { data } = supabase
    .storage
    .from(STORAGE_BUCKET)
    .getPublicUrl(objectPath);

  return data.publicUrl;
}

// ==========================================
// HEALTH CHECK
// ==========================================

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    application: "JANASEVA",
    storage: "supabase-postgresql"
  });
});

// ==========================================
// STAFF LOGIN
// ==========================================

const loginAttempts = new Map();

app.post("/api/auth/login", async (req, res) => {
  const ip =
    req.ip ||
    req.socket.remoteAddress ||
    "unknown";

  const nowMs = Date.now();

  const attempt = loginAttempts.get(ip) || {
    count: 0,
    resetAt: nowMs + 15 * 60 * 1000
  };

  if (attempt.resetAt <= nowMs) {
    attempt.count = 0;
    attempt.resetAt = nowMs + 15 * 60 * 1000;
  }

  if (attempt.count >= 8) {
    return res.status(429).json({
      error: "Too many login attempts. Try again in 15 minutes."
    });
  }

  try {
    const username = String(
      req.body.username || ""
    ).trim();

    const password = String(
      req.body.password || ""
    );

    const accounts = [
      {
        role: "official",
        username: process.env.OFFICIAL_USERNAME,
        password: process.env.OFFICIAL_PASSWORD
      },
      {
        role: "worker",
        username: process.env.WORKER_USERNAME,
        password: process.env.WORKER_PASSWORD
      }
    ];

    const account = accounts.find(a =>
      a.username &&
      a.username.toLowerCase() === username.toLowerCase()
    );

    const hashKey =
      account?.role === "official"
        ? "OFFICIAL_PASSWORD"
        : "WORKER_PASSWORD";

    if (
      !account ||
      !account.password ||
      !credentialHashes[hashKey] ||
      !(await bcrypt.compare(
        password,
        credentialHashes[hashKey]
      ))
    ) {
      attempt.count++;
      loginAttempts.set(ip, attempt);

      return res.status(401).json({
        error: "Invalid username or password."
      });
    }

    loginAttempts.delete(ip);

    const token = jwt.sign(
      {
        username: account.username,
        role: account.role
      },
      JWT_SECRET,
      { expiresIn: "8h" }
    );

    res.json({
      token,
      role: account.role,
      username: account.username
    });

  } catch (e) {
    console.error("Login error:", e);

    res.status(500).json({
      error: "Login failed."
    });
  }
});

// ==========================================
// PUBLIC COMPLAINT LIST
// ==========================================

app.get("/api/issues", async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from("issues")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(1000);

    if (error) throw error;

    res.json((data || []).map(safeIssue));

  } catch (e) {
    res.status(500).json({
      error: e.message
    });
  }
});

// ==========================================
// DEPARTMENTS
// ==========================================

app.get("/api/departments", async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from("departments")
      .select("id,name,ward")
      .eq("active", true)
      .order("name");

    if (error) throw error;

    res.json(data || []);

  } catch (e) {
    res.status(500).json({
      error: e.message
    });
  }
});

// ==========================================
// SUBMIT COMPLAINT
// CAMERA PHOTO IS REQUIRED
// ==========================================

app.post(
  "/api/issues",
  upload.single("image"),
  async (req, res) => {
    try {

      // IMPORTANT:
      // Reject every complaint without an attached image.
      if (!req.file) {
        return res.status(400).json({
          error: "A camera photo is required. Please capture and attach photo evidence before submitting."
        });
      }

      // Validate complaint fields.

      const lat = Number(req.body.latitude);
      const lon = Number(req.body.longitude);

      const category = String(
        req.body.category || ""
      ).trim().slice(0, 80);

      const description = String(
        req.body.description || ""
      ).trim().slice(0, 1000);

      if (
        !category ||
        !description ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180
      ) {
        return res.status(400).json({
          error: "Enter a category, description and valid map location."
        });
      }

      // Find possible nearby duplicate complaints.

      const {
        data: nearby,
        error: nearbyError
      } = await supabase
        .from("issues")
        .select(
          "id,category,description,latitude,longitude,report_count,created_at"
        )
        .eq("category", category)
        .neq("status", "Resolved")
        .limit(500);

      if (nearbyError) throw nearbyError;

      const possibleDuplicates = (nearby || []).filter(x =>
        x.latitude != null &&
        x.longitude != null &&
        distanceMeters(
          lat,
          lon,
          Number(x.latitude),
          Number(x.longitude)
        ) <= 150 &&
        (
          x.description.toLowerCase().includes(
            description.toLowerCase().slice(0, 30)
          ) ||
          description.toLowerCase().includes(
            x.description.toLowerCase().slice(0, 30)
          )
        )
      );

      // Upload mandatory photo.

      const imageUrl = await uploadImage(req.file);

      const severity = Math.max(
        1,
        Math.min(
          100,
          Number(req.body.severity) || 50
        )
      );

      const score = priorityScore(severity, 1);

      const now = new Date();

      const slaHours =
        category.toLowerCase().includes("water") ||
        category.toLowerCase().includes("road")
          ? 48
          : 72;

      const row = {
        category,
        title: `${category} reported`,
        description,

        latitude: lat,
        longitude: lon,

        address: String(
          req.body.address || "Location selected on map"
        ).slice(0, 180),

        severity,
        report_count: 1,
        priority_score: score,
        priority: priorityLabel(score),

        status: "Submitted",

        image_url: imageUrl,

        demo: false,

        sla_due_at: new Date(
          now.getTime() + slaHours * 3600000
        ).toISOString()
      };

      const {
        data,
        error
      } = await supabase
        .from("issues")
        .insert(row)
        .select("*")
        .single();

      if (error) throw error;

      // Save complaint history.

      await logHistory(
        data.id,
        null,
        "Submitted",
        {
          username: "Public visitor",
          role: "public"
        },
        "Complaint submitted with photo evidence"
      );

      res.status(201).json({
        message: "Complaint submitted successfully.",

        issue: safeIssue(data),

        possibleDuplicates: possibleDuplicates.map(x => ({
          id: x.id,
          category: x.category,
          description: x.description
        }))
      });

    } catch (e) {
      console.error("Complaint submission error:", e);

      res.status(500).json({
        error: e.message || "Could not submit complaint."
      });
    }
  }
);

// ==========================================
// UPDATE COMPLAINT STATUS
// ==========================================

app.patch(
  "/api/issues/:id/status",
  authRequired,
  async (req, res) => {
    try {
      const status = String(req.body.status || "");

      if (
        !STATUS_PERMISSIONS[req.user.role]?.includes(status)
      ) {
        return res.status(403).json({
          error: "Your role cannot set this status."
        });
      }

      const {
        data: current,
        error: readError
      } = await supabase
        .from("issues")
        .select("*")
        .eq("id", req.params.id)
        .single();

      if (readError || !current) {
        return res.status(404).json({
          error: "Complaint not found."
        });
      }

      const {
        data,
        error
      } = await supabase
        .from("issues")
        .update({
          status,
          updated_at: new Date().toISOString()
        })
        .eq("id", req.params.id)
        .select("*")
        .single();

      if (error) throw error;

      await logHistory(
        data.id,
        current.status,
        status,
        req.user,
        String(req.body.note || "").slice(0, 500)
      );

      res.json(safeIssue(data));

    } catch (e) {
      res.status(500).json({
        error: e.message
      });
    }
  }
);

// ==========================================
// ASSIGN DEPARTMENT
// OFFICIAL ONLY
// ==========================================

app.patch(
  "/api/issues/:id/assign",
  authRequired,
  requireRole("official"),
  async (req, res) => {
    try {
      const departmentId = String(
        req.body.departmentId || ""
      );

      if (!departmentId) {
        return res.status(400).json({
          error: "Select a department."
        });
      }

      const {
        data: dept,
        error: deptError
      } = await supabase
        .from("departments")
        .select("id")
        .eq("id", departmentId)
        .single();

      if (deptError || !dept) {
        return res.status(400).json({
          error: "Invalid department."
        });
      }

      const { data: current } = await supabase
        .from("issues")
        .select("status")
        .eq("id", req.params.id)
        .single();

      if (!current) {
        return res.status(404).json({
          error: "Complaint not found."
        });
      }

      const {
        data,
        error
      } = await supabase
        .from("issues")
        .update({
          department_id: departmentId,
          status: "Assigned",
          updated_at: new Date().toISOString()
        })
        .eq("id", req.params.id)
        .select("*")
        .single();

      if (error) throw error;

      const { error: assignmentError } = await supabase
        .from("assignments")
        .insert({
          issue_id: data.id,
          department_id: departmentId,
          assigned_by: req.user.username
        });

      if (assignmentError) throw assignmentError;

      await logHistory(
        data.id,
        current.status,
        "Assigned",
        req.user,
        "Assigned to department"
      );

      res.json(safeIssue(data));

    } catch (e) {
      res.status(500).json({
        error: e.message
      });
    }
  }
);

// ==========================================
// COMPLAINT HISTORY
// ==========================================

app.get(
  "/api/issues/:id/history",
  async (req, res) => {
    try {
      const {
        data,
        error
      } = await supabase
        .from("complaint_history")
        .select(
          "old_status,new_status,actor_role,created_at,note"
        )
        .eq("issue_id", req.params.id)
        .order("created_at");

      if (error) throw error;

      res.json(data || []);

    } catch (e) {
      res.status(500).json({
        error: e.message
      });
    }
  }
);

// ==========================================
// ANALYTICS
// ==========================================

app.get("/api/analytics", async (_req, res) => {
  try {
    const {
      data,
      error
    } = await supabase
      .from("issues")
      .select(
        "category,status,department_id,created_at,sla_due_at"
      );

    if (error) throw error;

    const rows = data || [];

    const count = key =>
      rows.reduce((acc, r) => {
        const k = r[key] || "Unassigned";
        acc[k] = (acc[k] || 0) + 1;
        return acc;
      }, {});

    res.json({
      total: rows.length,

      byStatus: count("status"),
      byCategory: count("category"),
      byDepartment: count("department_id"),

      overdue: rows.filter(r =>
        r.status !== "Resolved" &&
        r.sla_due_at &&
        new Date(r.sla_due_at) < new Date()
      ).length
    });

  } catch (e) {
    res.status(500).json({
      error: e.message
    });
  }
});

// ==========================================
// ERROR HANDLER
// ==========================================

app.use((err, _req, res, _next) => {
  console.error("Server error:", err);

  res.status(400).json({
    error: err.message || "Request failed."
  });
});

// ==========================================
// START SERVER
// ==========================================

app.listen(PORT, () => {
  console.log(
    `JANASEVA running at http://localhost:${PORT}`
  );
});
