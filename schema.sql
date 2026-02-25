-- Echo Graph RAG - Knowledge Graph Schema
-- Stores the entity graph connecting 30,626 doctrines across 674 engines

CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  type TEXT NOT NULL,       -- concept, authority, legal_code, entity, domain, keyword
  domain TEXT,
  properties TEXT,          -- JSON object with extra metadata
  doctrine_ids TEXT,        -- JSON array of source doctrine IDs
  weight REAL DEFAULT 1.0,  -- importance/centrality score
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  relationship TEXT NOT NULL,  -- related_to, cites, contradicts, specializes, generalizes, co_occurs, bridges
  weight REAL DEFAULT 1.0,
  properties TEXT,             -- JSON object with extra metadata
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS communities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT,
  node_ids TEXT,     -- JSON array of node IDs in this community
  summary TEXT,      -- LLM-generated or extracted summary of the community
  domains TEXT,      -- JSON array of domains represented
  size INTEGER DEFAULT 0,
  density REAL DEFAULT 0.0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS build_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,        -- build, rebuild, incremental
  nodes_created INTEGER DEFAULT 0,
  edges_created INTEGER DEFAULT 0,
  communities_found INTEGER DEFAULT 0,
  doctrines_processed INTEGER DEFAULT 0,
  duration_ms INTEGER DEFAULT 0,
  status TEXT DEFAULT 'running', -- running, complete, failed
  error TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_nodes_domain ON nodes(domain);
CREATE INDEX IF NOT EXISTS idx_nodes_type ON nodes(type);
CREATE INDEX IF NOT EXISTS idx_nodes_label ON nodes(label);
CREATE INDEX IF NOT EXISTS idx_edges_source ON edges(source_id);
CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target_id);
CREATE INDEX IF NOT EXISTS idx_edges_relationship ON edges(relationship);
CREATE INDEX IF NOT EXISTS idx_edges_weight ON edges(weight DESC);
CREATE INDEX IF NOT EXISTS idx_communities_domains ON communities(domains);
