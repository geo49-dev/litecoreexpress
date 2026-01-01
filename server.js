const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2');

const app = express();
const PORT = 8080;
const JWT_SECRET = '100oranges';

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// MySQL Connection Pool
const pool = mysql.createPool({
  host: 'localhost',
  user: 'root',
  password: '10863geo*', // CHANGE THIS to your MySQL password
  database: 'litecore_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

// Promisify pool for async/await
const promisePool = pool.promise();

// Test connection and initialize database
async function initializeDatabase() {
  try {
    const connection = await promisePool.getConnection();
    console.log('Connected to MySQL database: litecore_db');
    
    // Create usersexpress table
    await connection.query(`
      CREATE TABLE IF NOT EXISTS usersexpress (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Create cartexpress table
    await connection.query(`
      CREATE TABLE IF NOT EXISTS cartexpress (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        product VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES usersexpress(id) ON DELETE CASCADE
      )
    `);

    console.log('Database tables initialized: usersexpress, cartexpress');
    connection.release();
  } catch (error) {
    console.error('Database initialization error:', error);
    process.exit(1);
  }
}

// Initialize database on startup
initializeDatabase();

// Auth Middleware
const authenticateToken = (req, res, next) => {
  const token = req.headers['authorization'];

  if (!token) {
    return res.status(401).json({ error: 'Access denied. No token provided.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.userId = decoded.userId;
    next();
  } catch (error) {
    res.status(403).json({ error: 'Invalid or expired token' });
  }
};

// ==================== AUTH ROUTES ====================

// Register
app.post('/register', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  if (password.length < 4) {
    return res.status(400).json({ error: 'Password must be at least 4 characters' });
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 10);

    const [result] = await promisePool.query(
      'INSERT INTO usersexpress (username, password) VALUES (?, ?)',
      [username, hashedPassword]
    );

    res.json({
      status: 'success',
      message: 'User registered successfully',
      userId: result.insertId
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'Username already exists' });
    }
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Login
app.post('/login', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  try {
    const [rows] = await promisePool.query(
      'SELECT * FROM usersexpress WHERE username = ?',
      [username]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = rows[0];
    const isValidPassword = await bcrypt.compare(password, user.password);

    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '7d' });

    res.json({
      status: 'success',
      token,
      userId: user.id,
      username: user.username
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// ==================== USER ROUTES ====================

// Update password
app.put('/update', authenticateToken, async (req, res) => {
  const { oldPassword, newPassword } = req.body;

  if (!oldPassword || !newPassword) {
    return res.status(400).json({ error: 'Both old and new passwords required' });
  }

  if (newPassword.length < 4) {
    return res.status(400).json({ error: 'New password must be at least 4 characters' });
  }

  try {
    const [rows] = await promisePool.query(
      'SELECT * FROM usersexpress WHERE id = ?',
      [req.userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = rows[0];
    const isValidPassword = await bcrypt.compare(oldPassword, user.password);

    if (!isValidPassword) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await promisePool.query(
      'UPDATE usersexpress SET password = ? WHERE id = ?',
      [hashedPassword, req.userId]
    );

    res.json({
      status: 'success',
      message: 'Password updated successfully'
    });
  } catch (error) {
    console.error('Password update error:', error);
    res.status(500).json({ error: 'Password update failed' });
  }
});

// Delete account
app.delete('/delete', authenticateToken, async (req, res) => {
  try {
    const [result] = await promisePool.query(
      'DELETE FROM usersexpress WHERE id = ?',
      [req.userId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({
      status: 'success',
      message: 'Account deleted successfully'
    });
  } catch (error) {
    console.error('Account deletion error:', error);
    res.status(500).json({ error: 'Account deletion failed' });
  }
});

// ==================== CART ROUTES ====================

// Get cart
app.get('/cart', authenticateToken, async (req, res) => {
  try {
    const [rows] = await promisePool.query(
      'SELECT id, product, created_at FROM cartexpress WHERE user_id = ? ORDER BY created_at DESC',
      [req.userId]
    );

    res.json(rows);
  } catch (error) {
    console.error('Get cart error:', error);
    res.status(500).json({ error: 'Failed to fetch cart' });
  }
});

// Add to cart
app.post('/cart/add', authenticateToken, async (req, res) => {
  const { product } = req.body;

  if (!product || !product.trim()) {
    return res.status(400).json({ error: 'Product name required' });
  }

  try {
    const [result] = await promisePool.query(
      'INSERT INTO cartexpress (user_id, product) VALUES (?, ?)',
      [req.userId, product.trim()]
    );

    res.json({
      status: 'success',
      message: 'Product added to cart',
      cartItemId: result.insertId
    });
  } catch (error) {
    console.error('Add to cart error:', error);
    res.status(500).json({ error: 'Failed to add to cart' });
  }
});

// Search cart
app.get('/cart/search', authenticateToken, async (req, res) => {
  const { q } = req.query;

  if (!q || !q.trim()) {
    return res.status(400).json({ error: 'Search query required' });
  }

  try {
    const searchTerm = `%${q.trim()}%`;
    
    const [rows] = await promisePool.query(
      'SELECT id, product, created_at FROM cartexpress WHERE user_id = ? AND product LIKE ? ORDER BY created_at DESC',
      [req.userId, searchTerm]
    );

    res.json(rows);
  } catch (error) {
    console.error('Search error:', error);
    res.status(500).json({ error: 'Search failed' });
  }
});

// Remove from cart
app.delete('/cart/remove', authenticateToken, async (req, res) => {
  const { product } = req.body;

  if (!product || !product.trim()) {
    return res.status(400).json({ error: 'Product name required' });
  }

  try {
    const [result] = await promisePool.query(
      'DELETE FROM cartexpress WHERE user_id = ? AND product = ?',
      [req.userId, product.trim()]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Product not found in cart' });
    }

    res.json({
      status: 'success',
      message: 'Product removed from cart'
    });
  } catch (error) {
    console.error('Remove from cart error:', error);
    res.status(500).json({ error: 'Failed to remove from cart' });
  }
});

// Clear cart
app.delete('/cart/clear', authenticateToken, async (req, res) => {
  try {
    const [result] = await promisePool.query(
      'DELETE FROM cartexpress WHERE user_id = ?',
      [req.userId]
    );

    res.json({
      status: 'success',
      message: 'Cart cleared',
      itemsRemoved: result.affectedRows
    });
  } catch (error) {
    console.error('Clear cart error:', error);
    res.status(500).json({ error: 'Failed to clear cart' });
  }
});

// ==================== SERVER START ====================

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  pool.end((err) => {
    if (err) {
      console.error('Error closing database pool:', err);
    } else {
      console.log('Database connection pool closed');
    }
    process.exit(0);
  });
});