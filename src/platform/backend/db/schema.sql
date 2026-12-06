-- BidBlitz database schema
-- Run automatically by `npm run migrate`, or paste manually into a MySQL client.

CREATE DATABASE IF NOT EXISTS bidblitz CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE bidblitz;

-- ---------------------------------------------------------------------------
-- USERS  (buyers and sellers share one table; role controls what they can do)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  name           VARCHAR(120) NOT NULL,
  username       VARCHAR(60)  NOT NULL UNIQUE,
  email          VARCHAR(150) NOT NULL UNIQUE,
  mobile         VARCHAR(20)  DEFAULT NULL,
  password_hash  VARCHAR(255) NOT NULL,
  role           ENUM('buyer','seller','both') NOT NULL DEFAULT 'both',
  city           VARCHAR(100) DEFAULT NULL,
  state          VARCHAR(100) DEFAULT NULL,
  created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- PRODUCTS  (a "product" IS the auction/listing - lifecycle fields live here
-- instead of a separate auctions table, to keep read queries simple)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  seller_id           INT NOT NULL,
  product_name        VARCHAR(150) NOT NULL,
  category            ENUM('fruit','vegetable','grain','nut','pulse','other') NOT NULL DEFAULT 'other',
  description         TEXT,
  image_path          VARCHAR(255) DEFAULT NULL,
  quantity            DECIMAL(10,2) NOT NULL DEFAULT 1,
  unit                VARCHAR(20) NOT NULL DEFAULT 'kg',
  base_price          DECIMAL(10,2) NOT NULL,
  quality_score       DECIMAL(5,2) DEFAULT NULL,       -- 0-100, from image quality estimation
  suggested_price     DECIMAL(10,2) DEFAULT NULL,       -- ML/heuristic suggestion shown to seller
  start_time          DATETIME NOT NULL,
  end_time            DATETIME NOT NULL,
  status              ENUM('active','closed','cancelled') NOT NULL DEFAULT 'active',
  winner_id           INT DEFAULT NULL,
  winning_bid         DECIMAL(10,2) DEFAULT NULL,
  closed_at           DATETIME DEFAULT NULL,
  created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_products_seller FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_products_winner FOREIGN KEY (winner_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_products_status_end (status, end_time)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- BIDS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bids (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  product_id   INT NOT NULL,
  bidder_id    INT NOT NULL,
  amount       DECIMAL(10,2) NOT NULL,
  created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_bids_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  CONSTRAINT fk_bids_bidder  FOREIGN KEY (bidder_id)  REFERENCES users(id)    ON DELETE CASCADE,
  INDEX idx_bids_product_amount (product_id, amount DESC),
  INDEX idx_bids_product_created (product_id, created_at)
) ENGINE=InnoDB;
