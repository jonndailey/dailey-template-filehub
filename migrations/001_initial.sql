CREATE TABLE IF NOT EXISTS files (
  id INT AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(255) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  s3_key VARCHAR(500) NOT NULL,
  mime_type VARCHAR(100),
  size_bytes BIGINT DEFAULT 0,
  folder VARCHAR(255) DEFAULT '/',
  uploaded_by VARCHAR(100) DEFAULT 'admin',
  is_public BOOLEAN DEFAULT FALSE,
  download_count INT DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS folders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  path VARCHAR(500) NOT NULL UNIQUE,
  parent_path VARCHAR(500) DEFAULT '/',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO folders (name, path, parent_path) VALUES ('Documents', '/documents', '/');
INSERT INTO folders (name, path, parent_path) VALUES ('Images', '/images', '/');
INSERT INTO folders (name, path, parent_path) VALUES ('Shared', '/shared', '/')
