const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");
const multer = require("multer");
const path = require("path");
const fs = require("fs");

const db = require("./server/db");

const app = express();

app.use(cors());

// Fix CSP header to allow connections
app.use((req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self' localhost:* http://localhost:*; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; font-src 'self' data:; form-action 'self'"
  );
  next();
});

app.use(bodyParser.json());
app.use(express.static("public"));

// Serve uploads folder
app.use("/uploads", express.static("uploads"));

/* ============ USERS APPROVAL (VIDEOGRAPHER) ============ */

const ensureUsersApprovalColumn = () => {
  // Add approved column if missing (default approved)
  db.query(
    "ALTER TABLE users ADD COLUMN approved TINYINT(1) NOT NULL DEFAULT 1",
    (err) => {
      // If it already exists, MySQL throws an error; ignore.
      if (err) {
        const msg = String(err.message || "");
        if (!msg.toLowerCase().includes("duplicate column") && !msg.toLowerCase().includes("exists")) {
          console.error("Error adding users.approved column:", err);
        }
      } else {
        console.log("✓ Added users.approved column");
      }

      // Make sure existing rows have approved=1 unless they are videographer pending
      db.query(
        "UPDATE users SET approved = 1 WHERE approved IS NULL",
        () => {}
      );
    }
  );
};

ensureUsersApprovalColumn();

/* ============ VIDEOGRAPHER PACKAGES (EVENT + PRICE) ============ */

const createPackagesTable = () => {
  const createTableSql = `
    CREATE TABLE IF NOT EXISTS videographer_packages (
      id INT AUTO_INCREMENT PRIMARY KEY,
      videographer_id INT NOT NULL,
      package_name VARCHAR(120) NOT NULL,
      package_price DECIMAL(10,2) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_vp_videographer_id (videographer_id),
      CONSTRAINT fk_vp_videographer
        FOREIGN KEY (videographer_id) REFERENCES videographers(id)
        ON DELETE CASCADE
    )
  `;

  db.query(createTableSql, (err) => {
    if (err) {
      console.error("Error creating packages table:", err);
    } else {
      console.log("✓ Packages table ready");
    }
  });
};

createPackagesTable();

// Get packages for a videographer
app.get("/videographerPackages/:videographerId", (req, res) => {
  const videographerId = req.params.videographerId;

  db.query(
    "SELECT id, package_name, package_price FROM videographer_packages WHERE videographer_id = ? ORDER BY id DESC",
    [videographerId],
    (err, result) => {
      if (err) {
        console.log("Error fetching packages:", err);
        return res.status(500).json({ message: "Error fetching packages" });
      }
      res.json(result);
    }
  );
});

// Add a package
app.post("/videographerPackages", (req, res) => {
  const { videographer_id, package_name, package_price } = req.body;

  if (!videographer_id || !package_name || package_price === undefined || package_price === null) {
    return res.status(400).json({ message: "Missing required fields" });
  }

  db.query(
    "INSERT INTO videographer_packages (videographer_id, package_name, package_price) VALUES (?, ?, ?)",
    [videographer_id, String(package_name).trim(), package_price],
    (err) => {
      if (err) {
        console.log("Error adding package:", err);
        return res.status(500).json({ message: "Error adding package" });
      }
      res.json({ message: "Package added" });
    }
  );
});

// Update a package
app.put("/videographerPackages/:id", (req, res) => {
  const id = req.params.id;
  const { package_name, package_price } = req.body;

  if (!package_name || package_price === undefined || package_price === null) {
    return res.status(400).json({ message: "Missing required fields" });
  }

  db.query(
    "UPDATE videographer_packages SET package_name = ?, package_price = ? WHERE id = ?",
    [String(package_name).trim(), package_price, id],
    (err) => {
      if (err) {
        console.log("Error updating package:", err);
        return res.status(500).json({ message: "Error updating package" });
      }
      res.json({ message: "Package updated" });
    }
  );
});

// Delete a package
app.delete("/videographerPackages/:id", (req, res) => {
  const id = req.params.id;

  db.query("DELETE FROM videographer_packages WHERE id = ?", [id], (err) => {
    if (err) {
      console.log("Error deleting package:", err);
      return res.status(500).json({ message: "Error deleting package" });
    }
    res.json({ message: "Package deleted" });
  });
});

/* ============ CHANGE PASSWORD ============ */

app.put("/changePassword", (req, res) => {
  const { user_id, current_password, new_password } = req.body;

  if (!user_id || !current_password || !new_password) {
    return res.status(400).json({ message: "Missing required fields" });
  }

  db.query(
    "SELECT id, password FROM users WHERE id = ?",
    [user_id],
    (err, result) => {
      if (err) {
        console.log("Error fetching user for password change:", err);
        return res.status(500).json({ message: "Error changing password" });
      }

      if (!result || result.length === 0) {
        return res.status(404).json({ message: "User not found" });
      }

      const existing = result[0].password;
      if (existing !== current_password) {
        return res.status(400).json({ message: "Current password is incorrect" });
      }

      db.query(
        "UPDATE users SET password = ? WHERE id = ?",
        [new_password, user_id],
        (err2) => {
          if (err2) {
            console.log("Error updating password:", err2);
            return res.status(500).json({ message: "Error changing password" });
          }
          res.json({ message: "Password updated successfully" });
        }
      );
    }
  );
});

/* ---------------- IMAGE UPLOAD CONFIG ---------------- */

// Use uploads directory at project root (simpler path, avoids OneDrive issues)
const uploadsDir = path.resolve(__dirname, "uploads");
console.log("uploadsDir:", uploadsDir);

// Create directory if it doesn't exist
if (!fs.existsSync(uploadsDir)) {
  try {
    fs.mkdirSync(uploadsDir, { recursive: true });
    console.log("Created uploads directory");
  } catch (err) {
    console.error("Error creating directory:", err);
  }
}

const storage = multer.diskStorage({
destination: function (req, file, cb) {
console.log("Saving file to:", uploadsDir);
cb(null, uploadsDir);
},
filename: function (req, file, cb) {
const sanitizedName = Date.now() + "-" + file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
console.log("File name:", sanitizedName);
cb(null, sanitizedName);
}
});

const upload = multer({ 
  storage: storage
});

/* ---------------- HOME ---------------- */

app.get("/", (req, res) => {
res.send("Videography Booking System API");
});

/* ---------------- REGISTER CLIENT ---------------- */

app.post("/register", (req, res) => {

const { name, email, password, role } = req.body;

const normalizedRole = (role || "client").toLowerCase();
if (!["client", "videographer"].includes(normalizedRole)) {
  return res.status(400).json({ message: "Invalid role" });
}

db.query(
(normalizedRole === "videographer"
  ? "INSERT INTO users (name,email,password,role,approved) VALUES (?,?,?,?,?)"
  : "INSERT INTO users (name,email,password,role,approved) VALUES (?,?,?,?,?)"
),
(normalizedRole === "videographer"
  ? [name, email, password, "videographer", 0]
  : [name, email, password, "client", 1]
),
(err) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error saving user"});
}

// If videographer self-registers, create empty profile row too
if (normalizedRole === "videographer") {
  db.query(
    "INSERT INTO videographers (name,email,name_locked) VALUES (?,?,0)",
    [name, email],
    (err2) => {
      if (err2) {
        console.log(err2);
        // Still allow registration; profile can be fixed by admin
      }
      return res.json({message:"Registration successful. Waiting for admin approval."});
    }
  );
  return;
}

res.json({message:"Registration Successful"});

});

});

/* ---------------- LOGIN ---------------- */

app.post("/login", (req, res) => {

const { email, password } = req.body;

db.query(
"SELECT * FROM users WHERE email=? AND password=?",
[email, password],
(err, result) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Login error"});
}

if (result.length > 0) {
  const user = result[0];
  // Block videographer login until approved
  if (user.role === "videographer" && String(user.approved) !== "1") {
    return res.json({ role: "pending" });
  }
  res.json(user);
} 
else {
res.json({ role: "none" });
}

});

});

/* ---------------- CLIENT PROFILE ---------------- */

app.get("/profile/:id", (req, res) => {

const id = req.params.id;

db.query(
"SELECT name,email FROM users WHERE id=?",
[id],
(err, result) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error fetching profile"});
}

res.json(result[0]);

});

});

/* ---------------- ADMIN ADD VIDEOGRAPHER ---------------- */

app.post("/addVideographer", (req, res) => {

const { name, email, password } = req.body;

db.query(
"INSERT INTO users (name,email,password,role,approved) VALUES (?,?,?,?,?)",
[name, email, password, "videographer", 1],
(err) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error creating videographer login"});
}

/* create empty profile */

db.query(
"INSERT INTO videographers (name,email,name_locked) VALUES (?,?,0)",
[name, email],
(err) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error creating videographer profile"});
}

res.json({message:"Videographer added successfully"});

});

});

});

/* ---------------- DELETE VIDEOGRAPHER ---------------- */

app.delete("/deleteVideographer/:id", (req, res) => {

const videographerId = req.params.id;

// First get the videographer's email to delete from users table
db.query(
"SELECT email FROM videographers WHERE id=?",
[videographerId],
(err, result) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error deleting videographer"});
}

if (result.length === 0) {
return res.status(404).json({message:"Videographer not found"});
}

const email = result[0].email;

// Delete from videographers table
db.query(
"DELETE FROM videographers WHERE id=?",
[videographerId],
(err) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error deleting videographer profile"});
}

// Delete from users table
db.query(
"DELETE FROM users WHERE email=?",
[email],
(err) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error deleting videographer user"});
}

res.json({message:"Videographer deleted successfully"});

});

});

});

});

/* ---------------- GET VIDEOGRAPHERS WITH RATING ---------------- */

app.get("/videographers", (req, res) => {

db.query(
`SELECT videographers.*, 
AVG(ratings.rating) AS avg_rating
FROM videographers
JOIN users u ON u.email = videographers.email AND u.role = 'videographer' AND u.approved = 1
LEFT JOIN ratings 
ON videographers.id = ratings.videographer_id
GROUP BY videographers.id`,
(err, result) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error fetching videographers"});
}

res.json(result);

});

});

/* ---------------- ADMIN: VIEW ALL VIDEOGRAPHERS (INCLUDING PENDING) ---------------- */

app.get("/adminVideographers", (req, res) => {
  db.query(
    `SELECT videographers.*,
    u.id AS user_id,
    u.approved,
    AVG(ratings.rating) AS avg_rating
    FROM videographers
    JOIN users u ON u.email = videographers.email AND u.role = 'videographer'
    LEFT JOIN ratings ON videographers.id = ratings.videographer_id
    GROUP BY videographers.id, u.id, u.approved
    ORDER BY u.approved ASC, videographers.id DESC`,
    (err, result) => {
      if (err) {
        console.log("Error fetching admin videographers:", err);
        return res.status(500).json({ message: "Error fetching videographers" });
      }
      res.json(result);
    }
  );
});

app.put("/approveVideographer/:userId", (req, res) => {
  const userId = req.params.userId;
  db.query(
    "UPDATE users SET approved = 1 WHERE id = ? AND role = 'videographer'",
    [userId],
    (err) => {
      if (err) {
        console.log("Error approving videographer:", err);
        return res.status(500).json({ message: "Error approving videographer" });
      }
      res.json({ message: "Videographer approved" });
    }
  );
});

/* ---------------- ADMIN: VIDEOGRAPHER FULL PROFILE + BOOKINGS ---------------- */

app.get("/adminVideographerDetails/:videographerId", (req, res) => {
  const videographerId = req.params.videographerId;

  const profileSql = `
    SELECT v.*,
      u.id AS user_id,
      u.approved,
      AVG(r.rating) AS avg_rating,
      COUNT(DISTINCT b.id) AS bookings_count
    FROM videographers v
    JOIN users u ON u.email = v.email AND u.role = 'videographer'
    LEFT JOIN ratings r ON r.videographer_id = v.id
    LEFT JOIN bookings b ON b.videographer_id = v.id
    WHERE v.id = ?
    GROUP BY v.id, u.id, u.approved
  `;

  db.query(profileSql, [videographerId], (err, rows) => {
    if (err) {
      console.log("Error fetching admin videographer details:", err);
      return res.status(500).json({ message: "Error fetching videographer details" });
    }
    if (!rows || rows.length === 0) {
      return res.status(404).json({ message: "Videographer not found" });
    }

    const videographer = rows[0];

    const bookingsSqlNew = `
      SELECT b.id, b.event, b.date, b.status,
        COALESCE(b.package_name, '') AS package_name,
        COALESCE(b.package_price, '') AS package_price,
        u.name AS client_name,
        u.email AS client_email
      FROM bookings b
      LEFT JOIN users u ON u.id = b.client_id
      WHERE b.videographer_id = ?
      ORDER BY b.date DESC, b.id DESC
      LIMIT 50
    `;

    const bookingsSqlOld = `
      SELECT b.id, b.event, b.date, b.status,
        '' AS package_name,
        '' AS package_price,
        u.name AS client_name,
        u.email AS client_email
      FROM bookings b
      LEFT JOIN users u ON u.id = b.client_id
      WHERE b.videographer_id = ?
      ORDER BY b.date DESC, b.id DESC
      LIMIT 50
    `;

    db.query(bookingsSqlNew, [videographerId], (err2, bookings) => {
      if (err2) {
        const msg = String(err2.message || "").toLowerCase();
        // If schema doesn't have package columns, fall back to old query
        if (msg.includes("unknown column") && (msg.includes("package_name") || msg.includes("package_price"))) {
          return db.query(bookingsSqlOld, [videographerId], (err3, bookings2) => {
            if (err3) {
              console.log("Error fetching admin videographer bookings (fallback):", err3);
              videographer.bookings = [];
              return res.json(videographer);
            }
            videographer.bookings = bookings2 || [];
            return res.json(videographer);
          });
        }

        console.log("Error fetching admin videographer bookings:", err2);
        videographer.bookings = [];
        return res.json(videographer);
      }

      videographer.bookings = bookings || [];
      return res.json(videographer);
    });
  });
});

/* ---------------- BOOK VIDEOGRAPHER ---------------- */

app.post("/book",(req,res)=>{

const {client_id,videographer_id,event,date, package_price, package_name, location, place, additionalInfo} = req.body;

console.log("Booking request received:");
console.log("  client_id:", client_id);
console.log("  videographer_id:", videographer_id);
console.log("  event:", event);
console.log("  date:", date);

db.query(
"INSERT INTO bookings (client_id,videographer_id,event,date,package_name,package_price,location,place,additional_info) VALUES (?,?,?,?,?,?,?,?,?)",
[client_id,videographer_id,event,date, package_name || null, package_price || null, location || null, place || null, additionalInfo || null],
(err)=>{

if(err){
console.log("Booking insert error:", err);
// Fallback for older schema (no extra columns)
db.query(
  "INSERT INTO bookings (client_id,videographer_id,event,date) VALUES (?,?,?,?)",
  [client_id, videographer_id, event, date],
  (err2) => {
    if (err2) {
      console.log("Booking insert fallback error:", err2);
      return res.status(500).json({message:"Booking failed: " + err2.message});
    }
    console.log("Booking created successfully (fallback) for client_id:", client_id);
    res.json({message:"Booking successful"});
  }
);
return;
}

console.log("Booking created successfully for client_id:", client_id);
res.json({message:"Booking successful"});

});

});

/* ---------------- VIDEOGRAPHER BOOKINGS ---------------- */

app.get("/videographerBookings/:id",(req,res)=>{

const userId = req.params.id;

console.log("Fetching bookings for videographer user:", userId);

// First, get the videographer ID from the videographers table using the user's email
const userEmailSql = "SELECT email FROM users WHERE id = ?";
db.query(userEmailSql, [userId], (err, userResult) => {
  if (err) {
    console.log("Error getting user email:", err);
    return res.status(500).json({message:"Error fetching user"});
  }

  if (!userResult || userResult.length === 0) {
    console.log("User not found:", userId);
    return res.status(404).json({message:"User not found"});
  }

  const userEmail = userResult[0].email;
  console.log("User email:", userEmail);

  // Now get the videographer bookings using the email
  const sql = `
  SELECT bookings.id, users.name, bookings.event, bookings.date, bookings.status, videographers.price
  FROM bookings
  JOIN videographers ON bookings.videographer_id = videographers.id
  JOIN users ON bookings.client_id = users.id
  WHERE videographers.email = ?
  `;

  db.query(sql, [userEmail], (err, result) => {
    if (err) {
      console.log("Error fetching videographer bookings:", err);
      return res.status(500).json({message:"Error fetching bookings"});
    }

    console.log("Videographer bookings result:", result);
    res.json(result);
  });
});

});

/* ---------------- CLIENT BOOKINGS ---------------- */

app.get("/clientBookings/:id", (req, res) => {

const id = req.params.id;

console.log("Fetching bookings for client:", id);

db.query(
`SELECT bookings.id,
videographers.name AS videographer,
videographers.price AS price,
bookings.event,
bookings.date,
bookings.status,
videographers.id AS videographer_id
FROM bookings
JOIN videographers
ON bookings.videographer_id = videographers.id
WHERE bookings.client_id=?`,
[id],
(err, result) => {

if (err) {
console.log("Error fetching client bookings:", err);
return res.status(500).json({message:"Error fetching bookings"});
}

console.log("Client bookings result:", result);
res.json(result);

});

});

/* ---------------- APPROVE BOOKING ---------------- */

app.put("/approveBooking/:id", (req, res) => {

const bookingId = req.params.id;

console.log("Approving booking:", bookingId);

db.query(
"UPDATE bookings SET status='Approved' WHERE id=?",
[bookingId],
(err) => {

if (err) {
console.log("Error approving booking:", err);
return res.status(500).json({message:"Error approving booking"});
}

console.log("Booking approved:", bookingId);
res.json({message:"Booking approved"});

});

});

/* ---------------- PAY BOOKING ---------------- */

app.put("/payBooking/:id", (req, res) => {

const bookingId = req.params.id;

console.log("Processing payment for booking:", bookingId);

db.query(
"UPDATE bookings SET status='Paid' WHERE id=?",
[bookingId],
(err) => {

if (err) {
console.log("Error processing payment:", err);
return res.status(500).json({message:"Error processing payment"});
}

console.log("Payment successful, booking paid:", bookingId);
res.json({message:"Payment successful"});

});

});

/* ---------------- REJECT BOOKING ---------------- */

app.put("/rejectBooking/:id", (req, res) => {

const bookingId = req.params.id;

console.log("Rejecting booking:", bookingId);

db.query(
"UPDATE bookings SET status='Rejected' WHERE id=?",
[bookingId],
(err) => {

if (err) {
console.log("Error rejecting booking:", err);
return res.status(500).json({message:"Error rejecting booking"});
}

console.log("Booking rejected:", bookingId);
res.json({message:"Booking rejected"});

});

});

/* ---------------- ADD REVIEW/RATING ---------------- */

app.post("/addReview", (req, res) => {

const { videographer_id, client_id, rating, comment } = req.body;

console.log("Adding review:", { videographer_id, client_id, rating, comment });

// Check if comment column exists, if not just save rating
const sql = comment && comment.trim() 
? "INSERT INTO ratings (videographer_id, client_id, rating, comment, created_at) VALUES (?, ?, ?, ?, NOW())"
: "INSERT INTO ratings (videographer_id, client_id, rating) VALUES (?, ?, ?)";

const values = comment && comment.trim() 
? [videographer_id, client_id, rating, comment]
: [videographer_id, client_id, rating];

db.query(sql, values, (err) => {

if (err) {
console.log("Error adding review:", err);
// If comment column doesn't exist, try without it
if(err.message.includes("comment")){
db.query(
"INSERT INTO ratings (videographer_id, client_id, rating) VALUES (?, ?, ?)",
[videographer_id, client_id, rating],
(err2) => {
if(err2){
console.log("Error adding rating:", err2);
return res.status(500).json({message:"Error adding rating"});
}
console.log("Rating added successfully");
res.json({message:"Rating added successfully"});
}
);
}
else{
return res.status(500).json({message:"Error adding review"});
}
}
else{
console.log("Review/Rating added successfully");
res.json({message:"Review added successfully"});
}

});

});

/* ---------------- GET VIDEOGRAPHER DETAILS BY ID WITH RATINGS AND REVIEWS ---------------- */

app.get("/videographerDetails/:id", (req, res) => {

const videographerId = req.params.id;

db.query(
`SELECT videographers.*, 
AVG(ratings.rating) AS avg_rating
FROM videographers
LEFT JOIN ratings 
ON videographers.id = ratings.videographer_id
WHERE videographers.id = ?
GROUP BY videographers.id`,
[videographerId],
(err, result) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error fetching videographer"});
}

if (result.length > 0) {
const videographer = result[0];

// Get reviews for this videographer
const reviewsSqlWithComment = `
SELECT u.name, r.rating, r.comment
FROM ratings r
LEFT JOIN users u ON r.client_id = u.id
WHERE r.videographer_id = ?
ORDER BY r.rating DESC`;

const reviewsSqlWithoutComment = `
SELECT u.name, r.rating, '' AS comment
FROM ratings r
LEFT JOIN users u ON r.client_id = u.id
WHERE r.videographer_id = ?
ORDER BY r.rating DESC`;

db.query(reviewsSqlWithComment, [videographerId], (err2, reviews) => {
  if (err2) {
    const msg = String(err2.message || "").toLowerCase();
    if (msg.includes("unknown column") && msg.includes("comment")) {
      return db.query(reviewsSqlWithoutComment, [videographerId], (err3, reviews2) => {
        if (err3) {
          console.log("Error fetching reviews (fallback):", err3);
          videographer.reviews = [];
          return res.json(videographer);
        }
        videographer.reviews = reviews2 || [];
        return res.json(videographer);
      });
    }

    console.log("Error fetching reviews:", err2);
    videographer.reviews = [];
    return res.json(videographer);
  }

  videographer.reviews = reviews || [];
  return res.json(videographer);
});
} 
else {
res.status(404).json({message:"Videographer not found"});
}

});

});

/* ---------------- VIDEOGRAPHER PROFILE ---------------- */

app.get("/videographerProfile/:email", (req, res) => {

const email = req.params.email;

db.query(
"SELECT * FROM videographers WHERE email=?",
[email],
(err, result) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error fetching profile"});
}

if (result.length > 0) {
return res.json(result[0]);
}

// Backward compatibility: create a basic profile row if it doesn't exist yet.
db.query(
  "SELECT name, email FROM users WHERE email = ?",
  [email],
  (userErr, userResult) => {
    if (userErr) {
      console.log("Error checking user for profile fallback:", userErr);
      return res.json({});
    }

    if (!userResult || userResult.length === 0) {
      return res.json({});
    }

    const fallbackName = userResult[0].name || "";

    db.query(
      "INSERT INTO videographers (name, email, name_locked) VALUES (?, ?, 0)",
      [fallbackName, email],
      (insertErr) => {
        if (insertErr) {
          console.log("Error creating fallback videographer profile:", insertErr);
          return res.json({});
        }

        db.query(
          "SELECT * FROM videographers WHERE email = ?",
          [email],
          (finalErr, finalRows) => {
            if (finalErr) {
              console.log("Error fetching fallback profile:", finalErr);
              return res.json({});
            }
            return res.json(finalRows && finalRows.length ? finalRows[0] : {});
          }
        );
      }
    );
  }
);

});

});

/* ---------------- EDIT VIDEOGRAPHER PROFILE ---------------- */

app.put("/editVideographer", (req, res) => {

const { 
  name, 
  location, 
  event_type, 
  price, 
  rate_type,
  phone, 
  instagram, 
  photo, 
  portfolio_links,
  email 
} = req.body;

const photoValue = photo === undefined || photo === "" ? null : photo;

db.query(
  "UPDATE videographers SET name=?,location=?,event_type=?,price=?,rate_type=?,phone=?,instagram=?,photo=COALESCE(?, photo),portfolio_links=? WHERE email=?",
  [name, location, event_type, price, rate_type || null, phone || null, instagram || null, photoValue, portfolio_links || null, email],
  (err) => {

  if (err) {
    // Backward compatibility for older DB schemas that don't have new columns yet.
    if (err.code === "ER_BAD_FIELD_ERROR") {
      console.log("Falling back to legacy videographers update (missing optional columns):", err.sqlMessage);

      return db.query(
        "UPDATE videographers SET name=?,location=?,event_type=?,price=?,photo=COALESCE(?, photo) WHERE email=?",
        [name, location, event_type, price, photoValue, email],
        (legacyErr) => {
          if (legacyErr) {
            console.log(legacyErr);
            return res.status(500).json({message:"Error updating profile"});
          }
          return res.json({message:"Profile updated"});
        }
      );
    }

    console.log(err);
    return res.status(500).json({message:"Error updating profile"});
  }

  res.json({message:"Profile updated"});

  });

});

/* ---------------- UPLOAD PHOTO ---------------- */

app.post("/uploadPhoto", (req, res) => {
upload.single("photo")(req, res, function (err) {
if (err) {
console.error("Multer error:", err);
return res.status(500).json({message: "File upload error: " + err.message});
}

console.log("Upload endpoint hit");
console.log("req.file:", req.file);

if (!req.file) {
return res.status(400).json({message:"No file uploaded"});
}

const email = req.body.email;
const photoPath = "/uploads/" + req.file.filename;

console.log("Photo path:", photoPath);

db.query(
"UPDATE videographers SET photo=? WHERE email=?",
[photoPath, email],
(err) => {

if (err) {
console.log("Database error:", err);
return res.status(500).json({message:"Error uploading photo"});
}

console.log("Photo saved successfully");
res.json({photo:photoPath});

});
});
});

/* ---------------- ADD WORK LINK ---------------- */

app.put("/addWork", (req, res) => {

const { email, work_link } = req.body;

db.query(
"UPDATE videographers SET work_link=? WHERE email=?",
[work_link, email],
(err) => {

if (err) {
console.log(err);
return res.status(500).json({message:"Error updating work"});
}

res.json({message:"Work added successfully"});

});

});

/* ---------------- ADD RATING ---------------- */

app.post("/rate",(req,res)=>{

const {client_id,videographer_id,rating}=req.body;

db.query(
"INSERT INTO ratings (client_id,videographer_id,rating) VALUES (?,?,?)",
[client_id,videographer_id,rating],
(err)=>{

if(err){
console.log(err);
return res.status(500).json({message:"Error saving rating"});
}

res.json({message:"Rating submitted"});

});

});

/* ============ AVAILABILITY CALENDAR ENDPOINTS ============ */

/* CREATE AVAILABILITY TABLE IF NOT EXISTS */

app.get("/initAvailability", (req, res) => {
  const createTableSql = `
    CREATE TABLE IF NOT EXISTS videographer_availability (
      id INT AUTO_INCREMENT PRIMARY KEY,
      videographer_id INT NOT NULL,
      available_date DATE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY unique_date (videographer_id, available_date),
      FOREIGN KEY (videographer_id) REFERENCES videographers(id) ON DELETE CASCADE
    )
  `;

  db.query(createTableSql, (err) => {
    if (err) {
      console.log("Error creating availability table:", err);
      return res.status(500).json({message: "Error creating table"});
    }
    res.json({message: "Availability table ready"});
  });
});

/* GET VIDEOGRAPHER AVAILABLE DATES */

app.get("/videographerAvailability/:videographerId", (req, res) => {
  const videographerId = req.params.videographerId;

  db.query(
    "SELECT DATE_FORMAT(available_date, '%Y-%m-%d') AS available_date FROM videographer_availability WHERE videographer_id = ? ORDER BY available_date ASC",
    [videographerId],
    (err, result) => {
      if (err) {
        console.log("Error fetching availability:", err);
        return res.status(500).json({message: "Error fetching availability"});
      }
      res.json(result);
    }
  );
});

/* ADD AVAILABLE DATES */

app.post("/addAvailableDate", (req, res) => {
  const { videographer_id, available_date } = req.body;

  if (!videographer_id || !available_date) {
    return res.status(400).json({message: "Missing required fields"});
  }

  db.query(
    "INSERT INTO videographer_availability (videographer_id, available_date) VALUES (?, ?)",
    [videographer_id, available_date],
    (err) => {
      if (err) {
        if (err.code === 'ER_DUP_ENTRY') {
          return res.status(400).json({message: "Date already marked as available"});
        }
        console.log("Error adding available date:", err);
        return res.status(500).json({message: "Error adding date"});
      }
      res.json({message: "Date added successfully"});
    }
  );
});

/* REMOVE AVAILABLE DATE */

app.delete("/removeAvailableDate/:videographerId/:date", (req, res) => {
  const { videographerId, date } = req.params;

  db.query(
    "DELETE FROM videographer_availability WHERE videographer_id = ? AND available_date = ?",
    [videographerId, date],
    (err) => {
      if (err) {
        console.log("Error removing date:", err);
        return res.status(500).json({message: "Error removing date"});
      }
      res.json({message: "Date removed successfully"});
    }
  );
});

/* ADD MULTIPLE AVAILABLE DATES */

app.post("/addAvailableDates", (req, res) => {
  const { videographer_id, dates } = req.body;

  if (!videographer_id || !Array.isArray(dates) || dates.length === 0) {
    return res.status(400).json({message: "Invalid request"});
  }

  let completed = 0;
  let failed = 0;

  dates.forEach(date => {
    db.query(
      "INSERT INTO videographer_availability (videographer_id, available_date) VALUES (?, ?) ON DUPLICATE KEY UPDATE available_date = available_date",
      [videographer_id, date],
      (err) => {
        if (err) {
          failed++;
          console.log("Error adding date:", date, err);
        } else {
          completed++;
        }

        if (completed + failed === dates.length) {
          res.json({
            message: `Added ${completed} dates successfully`,
            failed: failed,
            total: dates.length
          });
        }
      }
    );
  });
});

/* CHECK IF DATE IS AVAILABLE FOR VIDEOGRAPHER */

app.get("/checkAvailability/:videographerId/:date", (req, res) => {
  const { videographerId, date } = req.params;

  db.query(
    "SELECT available_date FROM videographer_availability WHERE videographer_id = ? AND available_date = ?",
    [videographerId, date],
    (err, result) => {
      if (err) {
        console.log("Error checking availability:", err);
        return res.status(500).json({message: "Error checking availability"});
      }
      res.json({
        available: result.length > 0,
        date: date
      });
    }
  );
});

/* ============ END AVAILABILITY ENDPOINTS ============ */

/* INITIALIZE AVAILABILITY TABLE ON STARTUP */

const createAvailabilityTable = () => {
  const createTableSql = `
    CREATE TABLE IF NOT EXISTS videographer_availability (
      id INT AUTO_INCREMENT PRIMARY KEY,
      videographer_id INT NOT NULL,
      available_date DATE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY unique_date (videographer_id, available_date),
      FOREIGN KEY (videographer_id) REFERENCES videographers(id) ON DELETE CASCADE
    )
  `;

  db.query(createTableSql, (err) => {
    if (err) {
      console.error("Error creating availability table:", err);
    } else {
      console.log("✓ Availability table ready");
    }
  });
};

/* Call initialization on startup */
createAvailabilityTable();

/* ---------------- START SERVER ---------------- */

app.listen(3000, () => {
console.log("Server running on port 3000");
});