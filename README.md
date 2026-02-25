# :brain: Echo GraphRAG

**Knowledge Graph + Retrieval-Augmented Generation across 674 engines and 30,626 doctrines**

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![Hono](https://img.shields.io/badge/Hono-4.7-E36002?logo=hono&logoColor=white)](https://hono.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![D1 Database](https://img.shields.io/badge/D1-SQLite-003B57?logo=sqlite&logoColor=white)](https://developers.cloudflare.com/d1/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Echo GraphRAG constructs and queries a massive knowledge graph that connects **312,000+ nodes** and **3.3 million edges** spanning **101 knowledge domains**. It enables cross-domain reasoning that no single engine can provide alone by automatically extracting entities and relationships from the ECHO engine doctrine corpus, detecting communities via label propagation, and answering queries through multi-hop graph traversal with doctrine retrieval.

**Live:** `https://echo-graph-rag.bmcii1976.workers.dev`

---

## Table of Contents

- [Architecture](#architecture)
- [Graph Statistics](#graph-statistics)
- [How It Works](#how-it-works)
  - [Entity Extraction](#entity-extraction)
  - [Edge Detection](#edge-detection)
  - [Cross-Domain Reasoning](#cross-domain-reasoning)
  - [Community Detection](#community-detection)
  - [Build Pipeline](#build-pipeline-chunked-ingestion)
- [API Reference](#api-reference)
  - [GET /health](#get-health)
  - [GET /graph/stats](#get-graphstats)
  - [GET /graph/domains](#get-graphdomains)
  - [GET /graph/node/:id](#get-graphnodeid)
  - [GET /graph/connections/:domain1/:domain2](#get-graphconnectionsdomain1domain2)
  - [GET /graph/search](#get-graphsearch)
  - [GET /graph/build-history](#get-graphbuild-history)
  - [POST /graph/build](#post-graphbuild)
  - [POST /graph/query](#post-graphquery)
  - [POST /graph/traverse](#post-graphtraverse)
  - [POST /graph/community](#post-graphcommunity)
  - [POST /graph/explain](#post-graphexplain)
  - [POST /graph/subgraph](#post-graphsubgraph)
- [Infrastructure](#infrastructure)
- [Deployment](#deployment)
- [Project Structure](#project-structure)
- [License](#license)

---

## Architecture

```mermaid
graph TB
    subgraph Client["Client Layer"]
        API["REST API Consumers"]
        ECHO_OP["echo-op.com"]
        AGENTS["AI Agents / Claude Code"]
    end

    subgraph Worker["Echo GraphRAG Worker"]
        HONO["Hono Router + CORS"]

        subgraph Endpoints["API Endpoints"]
            BUILD["/graph/build"]
            QUERY["/graph/query"]
            TRAVERSE["/graph/traverse"]
            EXPLAIN["/graph/explain"]
            SUBGRAPH["/graph/subgraph"]
            COMMUNITY["/graph/community"]
            SEARCH["/graph/search"]
            STATS["/graph/stats"]
            DOMAINS["/graph/domains"]
            NODE["/graph/node/:id"]
            CONN["/graph/connections"]
        end

        subgraph Engine["Graph Processing Engine"]
            EXTRACT["Entity Extractor<br/>9 entity types"]
            EDGE_GEN["Edge Generator<br/>7 relationship types"]
            CROSS["Cross-Doctrine<br/>Edge Detector"]
            LP["Label Propagation<br/>Community Detection"]
            BFS["BFS Path Finder"]
        end
    end

    subgraph Storage["Cloudflare Storage"]
        D1_GRAPH["D1: echo-graph-rag<br/>nodes / edges / communities / build_log"]
        D1_DOCTRINES["D1: echo-engine-doctrines<br/>30,626 doctrines (cross-DB)"]
        KV["KV: CACHE<br/>Stats + query results (5 min TTL)"]
    end

    subgraph Services["Service Bindings"]
        RUNTIME["echo-engine-runtime<br/>674 engines, hybrid search"]
        BRAIN["echo-shared-brain<br/>Universal memory layer"]
    end

    Client --> HONO
    HONO --> Endpoints
    BUILD --> EXTRACT --> EDGE_GEN --> CROSS --> LP
    QUERY --> BFS
    TRAVERSE --> BFS
    EXPLAIN --> BFS

    EXTRACT --> D1_DOCTRINES
    EDGE_GEN --> D1_GRAPH
    CROSS --> D1_GRAPH
    LP --> D1_GRAPH
    BFS --> D1_GRAPH
    STATS --> KV
    QUERY --> D1_DOCTRINES

    Worker -.-> RUNTIME
    Worker -.-> BRAIN
```

### Graph Data Model

```mermaid
erDiagram
    NODES {
        text id PK "type:domain:normalized_label"
        text label "Human-readable name"
        text type "concept | authority | legal_code | entity | domain | keyword | precedent"
        text domain "Source knowledge domain"
        text properties "JSON metadata"
        text doctrine_ids "JSON array of source doctrine IDs"
        real weight "Importance / centrality score"
        text created_at
        text updated_at
    }

    EDGES {
        integer id PK
        text source_id FK
        text target_id FK
        text relationship "related_to | cites | contradicts | specializes | generalizes | co_occurs | bridges"
        real weight "Connection strength (0.0 - 3.0)"
        text properties "JSON metadata with doctrine_id"
        text created_at
    }

    COMMUNITIES {
        integer id PK
        text name "Top 3 concept labels joined"
        text node_ids "JSON array (max 500)"
        text summary "Auto-generated description"
        text domains "JSON array of domains"
        integer size "Member count"
        real density "Internal edge ratio"
        text created_at
    }

    BUILD_LOG {
        integer id PK
        text action "build | rebuild | incremental"
        integer nodes_created
        integer edges_created
        integer communities_found
        integer doctrines_processed
        integer duration_ms
        text status "running | complete | failed"
        text error
        text created_at
    }

    NODES ||--o{ EDGES : "source_id / target_id"
    NODES }o--o{ COMMUNITIES : "node_ids contains"
```

---

## Graph Statistics

| Metric | Value |
|--------|-------|
| **Total Nodes** | 312,000+ |
| **Total Edges** | 3,300,000+ |
| **Cross-Domain Edges** | 1,370,000+ |
| **Communities** | 60 |
| **Knowledge Domains** | 101 |
| **Source Doctrines** | 30,626 |
| **Source Engines** | 674 |

### Node Types

| Type | Description |
|------|-------------|
| `concept` | Core topics and key factors extracted from doctrines |
| `keyword` | Individual keywords from doctrine keyword arrays |
| `authority` | Legal authorities, case law, regulatory bodies |
| `legal_code` | IRC sections, CFR regulations, USC references |
| `precedent` | Controlling precedent from doctrines |
| `entity` | Entity scope references (corporations, partnerships, etc.) |
| `domain` | Domain hub nodes representing entire knowledge areas |

### Edge Relationships

| Relationship | Weight | Description |
|-------------|--------|-------------|
| `bridges` | 1.0 | Cross-domain connection (highest signal) |
| `cites` | 0.8-0.9 | Concept cites an authority or legal code |
| `specializes` | 0.6 | Keyword specializes a broader concept |
| `generalizes` | 0.6 | Concept generalizes a keyword |
| `co_occurs` | 0.5 | Co-occurrence within the same doctrine |
| `related_to` | 0.3 | Domain-to-concept relationship |
| `contradicts` | varies | Conflicting doctrines (detected via counter-arguments) |

---

## How It Works

### Entity Extraction

The build pipeline processes each doctrine through a 9-stage entity extractor that produces typed graph nodes:

1. **Topic** -- The doctrine's primary topic becomes a `concept` node
2. **Keywords** -- Each keyword (length > 2) becomes a `keyword` node
3. **Primary Authorities** -- Case law and legal authorities become `authority` nodes
4. **Controlling Precedent** -- The doctrine's controlling precedent becomes a `precedent` node
5. **Key Factors** -- Each factor (length > 5) becomes a `concept` node
6. **Entity Scope** -- Entity type references become `entity` nodes
7. **Domain** -- The engine's domain becomes a `domain` hub node
8. **Legal Code References** -- Regex extraction of IRC/USC/26 U.S.C. references becomes `legal_code` nodes
9. **Regulation References** -- Regex extraction of Treas. Reg./26 C.F.R. references becomes `legal_code` nodes

Node IDs follow the pattern `{type}:{domain}:{normalized_label}` (truncated to 200 chars) ensuring deterministic deduplication across builds.

### Edge Detection

Edges are generated through three mechanisms:

**Intra-Doctrine Edges** -- All entities extracted from the same doctrine form pairwise edges with relationship types determined by the node type combination:

- `concept` + `authority` = `cites` (weight 0.8)
- `concept` + `legal_code` = `cites` (weight 0.9)
- `keyword` + `concept` = `specializes` / `generalizes` (weight 0.6)
- `domain` + anything = `related_to` (weight 0.3)
- Cross-domain entity pairs = `bridges` (weight 1.0)
- Everything else = `co_occurs` (weight 0.5)

**Cross-Doctrine Edges** -- After processing all doctrines, the system scans the node map for nodes referenced by multiple doctrines. Nodes that share doctrine references receive `related_to` or `bridges` edges (if cross-domain), with weight proportional to shared doctrine count (capped at 2.0). This pass is limited to graphs with fewer than 10,000 unique nodes per chunk, with a hard cap of 50,000 cross-edges to prevent quadratic blowup.

**Weight Strengthening** -- Duplicate edges (same source, target, and relationship) are not inserted twice. Instead, the existing edge's weight is incremented by 0.1 (capped at 3.0), making frequently-reinforced connections stronger.

### Cross-Domain Reasoning

The core value of GraphRAG is answering questions that require knowledge from multiple domains simultaneously. When a query like "How does oil and gas taxation interact with partnership entity structures?" arrives:

1. **Keyword extraction** -- Stop words are removed, yielding search terms like `oil`, `gas`, `taxation`, `partnership`, `entity`, `structures`
2. **Node matching** -- Each keyword is searched against node labels using `INSTR()` (not `LIKE`, which can trigger D1 complexity errors on large datasets)
3. **Hub detection** -- Nodes with more than 500 edges are flagged as hubs and excluded from the traversal frontier to prevent graph explosion
4. **Multi-hop traversal** -- From matched nodes, the system traverses up to 5 hops outward (default 2), following the highest-weighted edges first, with a strict 8-second time budget
5. **Domain pair analysis** -- Traversed edges that cross domain boundaries are grouped by domain pair, producing `CrossDomainInsight` objects with bridging concepts and strength scores
6. **Doctrine retrieval** -- Connected doctrines are scored by relevance (cosine similarity of node labels to query keywords, weighted by node centrality) and fetched from the cross-database `echo-engine-doctrines` D1

The result is a response that connects, for example, Tax domain doctrines about IRC Section 704(b) allocations with Landman domain doctrines about working interest conveyances -- a connection neither engine could surface alone.

### Community Detection

Community detection uses a **weighted label propagation algorithm**:

1. **Initialization** -- Every node in the graph receives a unique label
2. **Propagation** (5 iterations) -- In each iteration, nodes are shuffled randomly, then each node adopts the label with the highest weighted vote from its neighbors
3. **Grouping** -- Nodes with the same final label form a community
4. **Filtering** -- Communities with fewer than 3 members are discarded
5. **Metadata** -- Each community is named after its top 3 concepts (by weight), its density (ratio of internal edges to maximum possible edges) is computed, and a summary is auto-generated
6. **Storage** -- Community node lists are capped at 500 members for storage efficiency

The algorithm operates on the top 10,000 edges (by weight, minimum 0.5) to keep computation within Cloudflare Worker CPU limits. Communities are stored in D1 and refreshed on each build or via the `/graph/community` endpoint with `refresh: true`.

### Build Pipeline (Chunked Ingestion)

The graph is built from the `echo-engine-doctrines` D1 database using a chunked pipeline to stay within Cloudflare Worker limits:

```
Step 1: Fetch doctrines (max 3,000 per invocation, configurable up to 5,000)
   |
Step 2: Extract entities from each doctrine (9-stage extractor)
   |
Step 3: Generate intra-doctrine edges
   |
Step 4: Detect cross-doctrine edges (if < 10,000 nodes)
   |
Step 5: Deduplicate nodes and edges
   |
Step 6: Batch insert into D1 (80 statements per batch, D1 limit ~100)
   |
Step 7: Run community detection (label propagation, 5 iterations)
   |
Step 8: Log build to build_log, invalidate KV cache
   |
Step 9: Return next_offset if more doctrines remain
```

For a full build of 30,626 doctrines, the process requires multiple invocations:

```bash
# Chunk 1: doctrines 0-2999
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/build \
  -H "Content-Type: application/json" \
  -d '{"force_rebuild": true, "max_doctrines": 3000, "start_offset": 0}'

# Chunk 2: doctrines 3000-5999 (use next_offset from previous response)
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/build \
  -H "Content-Type: application/json" \
  -d '{"max_doctrines": 3000, "start_offset": 3000}'

# Continue until has_more is false...
```

The first chunk uses `force_rebuild: true` to clear existing data. Subsequent chunks append incrementally. Each chunk returns `{ has_more, next_offset, total_doctrines }` to drive the loop.

---

## API Reference

Base URL: `https://echo-graph-rag.bmcii1976.workers.dev`

All endpoints return JSON. CORS is enabled for all origins. POST endpoints accept `Content-Type: application/json`.

---

### GET /health

Health check with node/edge counts.

**Request:**
```bash
curl https://echo-graph-rag.bmcii1976.workers.dev/health
```

**Response:**
```json
{
  "status": "healthy",
  "service": "echo-graph-rag",
  "version": "1.0.0",
  "graph": {
    "nodes": 312847,
    "edges": 3301542
  },
  "uptime": 1740441600000,
  "environment": "production"
}
```

---

### GET /graph/stats

Comprehensive graph statistics including node/edge distributions, most connected nodes, density, and average degree. Results are cached in KV for 5 minutes.

**Request:**
```bash
curl https://echo-graph-rag.bmcii1976.workers.dev/graph/stats
```

**Response:**
```json
{
  "total_nodes": 312847,
  "total_edges": 3301542,
  "total_communities": 60,
  "node_type_distribution": {
    "concept": 145230,
    "keyword": 98412,
    "authority": 31044,
    "legal_code": 12890,
    "domain": 101,
    "entity": 18200,
    "precedent": 6970
  },
  "edge_relationship_distribution": {
    "co_occurs": 1420000,
    "bridges": 1370000,
    "cites": 280000,
    "specializes": 120000,
    "generalizes": 85000,
    "related_to": 26542
  },
  "domain_distribution": {
    "tx": { "nodes": 14200, "edges": 0 },
    "lg": { "nodes": 12800, "edges": 0 },
    "lm": { "nodes": 11500, "edges": 0 }
  },
  "most_connected_nodes": [
    { "id": "concept:tx:tax_liability", "label": "tax liability", "connections": 4521 },
    { "id": "authority:authority:irs", "label": "IRS", "connections": 3890 }
  ],
  "cross_domain_edge_count": 1370000,
  "avg_degree": 21.12,
  "density": 0.0001,
  "last_build": "2026-02-25T06:00:00.000Z"
}
```

---

### GET /graph/domains

List all knowledge domains with node counts, edge counts, top concepts, and connected domains.

**Request:**
```bash
curl https://echo-graph-rag.bmcii1976.workers.dev/graph/domains
```

**Response:**
```json
{
  "domains": [
    {
      "domain": "tx",
      "node_count": 14200,
      "edge_count": 89400,
      "top_concepts": ["tax liability", "depreciation", "capital gains", "partnership allocations", "estate tax"],
      "connected_domains": ["lg", "lm", "acct", "re", "authority"]
    },
    {
      "domain": "lg",
      "node_count": 12800,
      "edge_count": 76200,
      "top_concepts": ["contract analysis", "litigation risk", "regulatory compliance"],
      "connected_domains": ["tx", "lm", "re", "ins"]
    }
  ],
  "total": 101
}
```

---

### GET /graph/node/:id

Retrieve a single node by its exact ID, along with its edges and connected nodes.

**Parameters:**
| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | path (URL-encoded) | The node ID, e.g. `concept:tx:tax_liability` |

**Request:**
```bash
curl "https://echo-graph-rag.bmcii1976.workers.dev/graph/node/concept%3Atx%3Atax_liability"
```

**Response:**
```json
{
  "node": {
    "id": "concept:tx:tax_liability",
    "label": "tax liability",
    "type": "concept",
    "domain": "tx",
    "properties": { "context": "Federal income tax liability computation" },
    "doctrine_ids": ["1042", "1088", "1156", "1290"],
    "weight": 4,
    "created_at": "2026-02-25T06:00:00.000Z",
    "updated_at": "2026-02-25T06:00:00.000Z"
  },
  "edges": [
    {
      "id": 89421,
      "source_id": "concept:tx:tax_liability",
      "target_id": "authority:authority:irc section 1",
      "relationship": "cites",
      "weight": 0.9,
      "properties": { "doctrine_id": "1042" },
      "created_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "connected_nodes": [
    {
      "id": "authority:authority:irc section 1",
      "label": "IRC Section 1",
      "type": "authority",
      "domain": "authority",
      "properties": {},
      "doctrine_ids": ["1042", "1088"],
      "weight": 2,
      "created_at": "2026-02-25T06:00:00.000Z",
      "updated_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "connection_count": 45
}
```

---

### GET /graph/connections/:domain1/:domain2

Find direct cross-domain edges and bridging nodes between two domains.

**Parameters:**
| Parameter | Type | Description |
|-----------|------|-------------|
| `domain1` | path | First domain (e.g. `tx`) |
| `domain2` | path | Second domain (e.g. `lm`) |

**Request:**
```bash
curl https://echo-graph-rag.bmcii1976.workers.dev/graph/connections/tx/lm
```

**Response:**
```json
{
  "from_domain": "tx",
  "to_domain": "lm",
  "shortest_path": [
    {
      "id": "concept:tx:mineral_rights_taxation",
      "label": "mineral rights taxation",
      "type": "concept",
      "domain": "tx",
      "properties": {},
      "doctrine_ids": ["1200", "1205"],
      "weight": 3,
      "created_at": "2026-02-25T06:00:00.000Z",
      "updated_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "bridging_edges": [
    {
      "id": 241500,
      "source_id": "concept:tx:mineral_rights_taxation",
      "target_id": "concept:lm:mineral_interest_conveyance",
      "relationship": "bridges",
      "weight": 1.0,
      "properties": { "doctrine_id": "1200" },
      "created_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "bridging_doctrines": [],
  "total_paths": 35
}
```

---

### GET /graph/search

Search nodes by label substring, optionally filtered by type and domain. Uses `INSTR()` for D1-safe substring matching.

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `q` | string | yes | Search term |
| `type` | string | no | Filter by node type |
| `domain` | string | no | Filter by domain |
| `limit` | integer | no | Max results (default 20, max 100) |

**Request:**
```bash
curl "https://echo-graph-rag.bmcii1976.workers.dev/graph/search?q=depreciation&type=concept&limit=5"
```

**Response:**
```json
{
  "nodes": [
    {
      "id": "concept:tx:depreciation",
      "label": "depreciation",
      "type": "concept",
      "domain": "tx",
      "properties": { "context": "MACRS depreciation schedules" },
      "doctrine_ids": ["1010", "1015", "1022"],
      "weight": 3,
      "created_at": "2026-02-25T06:00:00.000Z",
      "updated_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "total": 1,
  "query": "depreciation"
}
```

---

### GET /graph/build-history

View the build log showing past build/rebuild operations, their status, durations, and counts.

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `limit` | integer | no | Max entries (default 20, max 100) |

**Request:**
```bash
curl "https://echo-graph-rag.bmcii1976.workers.dev/graph/build-history?limit=5"
```

**Response:**
```json
{
  "builds": [
    {
      "id": 14,
      "action": "incremental",
      "nodes_created": 28410,
      "edges_created": 312500,
      "communities_found": 60,
      "doctrines_processed": 3000,
      "duration_ms": 24500,
      "status": "complete",
      "error": null,
      "created_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "total": 5
}
```

---

### POST /graph/build

Build or rebuild the knowledge graph from engine doctrines. Processes doctrines in chunks to stay within Worker CPU limits.

**Request Body:**
| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `force_rebuild` | boolean | `false` | Clear all existing graph data before building (only applies when `start_offset` is 0) |
| `domains` | string[] | all | Filter to specific domains |
| `batch_size` | integer | 500 | Doctrines per D1 fetch batch (max 500) |
| `max_doctrines` | integer | 3000 | Max doctrines per invocation (max 5000) |
| `start_offset` | integer | 0 | Offset into the doctrine table for chunked builds |

**Request:**
```bash
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/build \
  -H "Content-Type: application/json" \
  -d '{
    "force_rebuild": true,
    "max_doctrines": 3000,
    "start_offset": 0
  }'
```

**Response:**
```json
{
  "status": "partial",
  "build_id": 14,
  "nodes_created": 28410,
  "edges_created": 312500,
  "communities_found": 42,
  "doctrines_processed": 3000,
  "domains_connected": ["tx", "lg", "lm", "acct", "re", "authority", "regulation", "tax_code"],
  "duration_ms": 24500,
  "next_offset": 3000,
  "has_more": true,
  "total_doctrines": 30626
}
```

When `has_more` is `true`, issue another request with `start_offset` set to `next_offset` (without `force_rebuild`) to continue building. Repeat until `status` is `"complete"`.

---

### POST /graph/query

The primary GraphRAG endpoint. Accepts a natural language query, finds matching nodes, traverses the graph with multi-hop expansion, retrieves connected doctrines, and generates cross-domain insights.

**Request Body:**
| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `query` | string | *required* | Natural language query |
| `max_hops` | integer | 2 | Traversal depth (max 5) |
| `max_results` | integer | 20 | Max nodes returned (max 50) |
| `domains` | string[] | all | Filter to specific domains |
| `include_doctrines` | boolean | `true` | Fetch full doctrine content for connected doctrines |

**Request:**
```bash
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/query \
  -H "Content-Type: application/json" \
  -d '{
    "query": "oil and gas taxation partnership structures",
    "max_hops": 2,
    "max_results": 10,
    "include_doctrines": true
  }'
```

**Response:**
```json
{
  "query": "oil and gas taxation partnership structures",
  "matched_nodes": [
    {
      "id": "concept:tx:oil_gas_taxation",
      "label": "oil and gas taxation",
      "type": "concept",
      "domain": "tx",
      "properties": {},
      "doctrine_ids": ["1200", "1205", "1210"],
      "weight": 3,
      "created_at": "2026-02-25T06:00:00.000Z",
      "updated_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "traversed_edges": [
    {
      "id": 450012,
      "source_id": "concept:tx:oil_gas_taxation",
      "target_id": "concept:tx:depletion_allowance",
      "relationship": "co_occurs",
      "weight": 0.5,
      "properties": {},
      "created_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "connected_doctrines": [
    {
      "doctrine_id": "1200",
      "engine_id": "TX05",
      "domain": "tx",
      "topic": "Oil and Gas Percentage Depletion",
      "content": "IRC Section 613A provides percentage depletion for independent producers...",
      "relevance_score": 2.45,
      "connection_path": ["oil and gas taxation", "depletion allowance"]
    }
  ],
  "cross_domain_insights": [
    {
      "from_domain": "tx",
      "to_domain": "lm",
      "bridging_concepts": ["mineral rights", "working interest", "royalty income"],
      "bridging_doctrines": ["1200", "1205", "2450", "2455"],
      "relationship_type": "cross_domain",
      "strength": 0.6
    }
  ],
  "communities_involved": [
    {
      "id": 7,
      "name": "oil and gas taxation + mineral rights + depletion allowance",
      "node_ids": ["..."],
      "summary": "Cluster of 45 connected concepts across domains: tx, lm, authority. Key topics: oil and gas taxation, mineral rights, depletion allowance.",
      "domains": ["tx", "lm", "authority"],
      "size": 45,
      "density": 0.312,
      "created_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "stats": {
    "nodes_searched": 34,
    "edges_traversed": 78,
    "domains_crossed": 5,
    "hops_used": 2
  },
  "partial": false,
  "time_ms": 1240
}
```

**Performance Notes:**
- An 8-second time budget prevents Worker CPU timeout. If exceeded, the response includes `"partial": true` with whatever results were collected.
- Hub nodes (>500 edges) are automatically excluded from the traversal frontier to prevent graph explosion.
- The frontier is capped at 10 non-hub nodes per hop, and each node expands at most 8 edges (highest weight first).
- Doctrine retrieval is capped at 10 doctrines per query.

---

### POST /graph/traverse

Manual graph traversal from a specific start node. Supports directional traversal and filtering by domain or relationship type.

**Request Body:**
| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `start_node` | string | *required* | Node ID or label substring to search |
| `direction` | string | `"both"` | `"outbound"`, `"inbound"`, or `"both"` |
| `max_depth` | integer | 2 | Traversal depth (max 5) |
| `filter_domain` | string | none | Only traverse into nodes of this domain |
| `filter_relationship` | EdgeRelationship | none | Only follow edges of this type |

**Request:**
```bash
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/traverse \
  -H "Content-Type: application/json" \
  -d '{
    "start_node": "depreciation",
    "direction": "both",
    "max_depth": 2,
    "filter_relationship": "cites"
  }'
```

**Response:**
```json
{
  "start_node": {
    "id": "concept:tx:depreciation",
    "label": "depreciation",
    "type": "concept",
    "domain": "tx",
    "properties": {},
    "doctrine_ids": ["1010", "1015"],
    "weight": 2,
    "created_at": "2026-02-25T06:00:00.000Z",
    "updated_at": "2026-02-25T06:00:00.000Z"
  },
  "visited": [],
  "edges": [],
  "depth_reached": 2,
  "paths": [
    ["concept:tx:depreciation", "authority:authority:irc section 168", "concept:tx:macrs"]
  ],
  "partial": false,
  "time_ms": 320
}
```

**Notes:**
- If `start_node` is not an exact ID match, the system searches by label substring using `INSTR()` and uses the highest-weight match.
- A 10-second time budget applies. The frontier is capped at 15 nodes per hop, 12 edges per node.

---

### POST /graph/community

List or refresh communities detected via label propagation.

**Request Body:**
| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `refresh` | boolean | `false` | Re-run community detection |
| `min_size` | integer | 3 | Minimum community size to return |

**List communities:**
```bash
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/community \
  -H "Content-Type: application/json" \
  -d '{"min_size": 5}'
```

**Response:**
```json
{
  "communities": [
    {
      "id": 1,
      "name": "tax liability + income recognition + adjusted gross income",
      "node_ids": ["concept:tx:tax_liability", "concept:tx:income_recognition", "..."],
      "summary": "Cluster of 120 connected concepts across domains: tx, acct, authority. Key topics: tax liability, income recognition, adjusted gross income.",
      "domains": ["tx", "acct", "authority"],
      "size": 120,
      "density": 0.089,
      "created_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "total": 48,
  "min_size_filter": 5
}
```

**Refresh communities:**
```bash
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/community \
  -H "Content-Type: application/json" \
  -d '{"refresh": true}'
```

**Response:**
```json
{
  "status": "complete",
  "communities_found": 60,
  "message": "Detected 60 communities via label propagation"
}
```

---

### POST /graph/explain

Find and explain the shortest path between two concepts using BFS traversal.

**Request Body:**
| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `concept_a` | string | *required* | First concept (label substring) |
| `concept_b` | string | *required* | Second concept (label substring) |
| `max_hops` | integer | 3 | Maximum path length (max 5) |

**Request:**
```bash
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/explain \
  -H "Content-Type: application/json" \
  -d '{
    "concept_a": "depreciation",
    "concept_b": "mineral rights",
    "max_hops": 4
  }'
```

**Response (connected):**
```json
{
  "connected": true,
  "concept_a": { "id": "concept:tx:depreciation", "label": "depreciation", "domain": "tx" },
  "concept_b": { "id": "concept:lm:mineral_rights", "label": "mineral rights", "domain": "lm" },
  "path_length": 3,
  "path_nodes": [
    { "id": "concept:tx:depreciation", "label": "depreciation", "type": "concept", "domain": "tx", "...": "..." },
    { "id": "concept:tx:cost_depletion", "label": "cost depletion", "type": "concept", "domain": "tx", "...": "..." },
    { "id": "concept:tx:mineral_interest_basis", "label": "mineral interest basis", "type": "concept", "domain": "tx", "...": "..." },
    { "id": "concept:lm:mineral_rights", "label": "mineral rights", "type": "concept", "domain": "lm", "...": "..." }
  ],
  "path_edges": [],
  "doctrines_along_path": ["1010", "1015", "1200", "2450"],
  "explanation": "[tx] depreciation -> [tx] cost depletion -> [tx] mineral interest basis -> [lm] mineral rights"
}
```

**Response (not connected):**
```json
{
  "connected": false,
  "concept_a": { "id": "concept:tx:depreciation", "label": "depreciation", "domain": "tx" },
  "concept_b": { "id": "concept:vet:canine_surgery", "label": "canine surgery", "domain": "vet" },
  "message": "No path found within 4 hops"
}
```

**Notes:**
- Uses BFS with a 200-node queue limit and 8-second time budget.
- Each node expands at most 15 edges (highest weight first).
- The `explanation` field provides a human-readable domain-annotated path string.

---

### POST /graph/subgraph

Extract a local subgraph around a topic, useful for visualization or focused analysis.

**Request Body:**
| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `topic` | string | *required* | Topic to center the subgraph on (label substring) |
| `radius` | integer | 2 | Expansion radius in hops (max 4) |
| `max_nodes` | integer | 100 | Maximum nodes in the subgraph (max 500) |

**Request:**
```bash
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/subgraph \
  -H "Content-Type: application/json" \
  -d '{
    "topic": "contract analysis",
    "radius": 2,
    "max_nodes": 50
  }'
```

**Response:**
```json
{
  "topic": "contract analysis",
  "nodes": [
    {
      "id": "concept:lg:contract_analysis",
      "label": "contract analysis",
      "type": "concept",
      "domain": "lg",
      "properties": {},
      "doctrine_ids": ["500", "505"],
      "weight": 2,
      "created_at": "2026-02-25T06:00:00.000Z",
      "updated_at": "2026-02-25T06:00:00.000Z"
    }
  ],
  "edges": [],
  "domains": ["lg", "re", "ins"],
  "partial": false,
  "time_ms": 890,
  "stats": {
    "node_count": 47,
    "edge_count": 112,
    "domain_count": 3,
    "radius_used": 2
  }
}
```

**Notes:**
- Seed nodes are the top 5 matches for the topic (by weight).
- Expansion uses highest-weight edges (10 per node, 20 frontier nodes per radius step).
- An 8-second time budget applies; `partial: true` indicates early termination.
- Only edges where both endpoints exist in the subgraph are returned.

---

## Infrastructure

### Cloudflare Resources

| Resource | Binding | ID / Name |
|----------|---------|-----------|
| **D1 Database** (primary) | `DB` | `echo-graph-rag` (21e2bff9-d95d-434a-bb33-f413b5ec0364) |
| **D1 Database** (doctrines) | `DOCTRINES_DB` | `echo-engine-doctrines` (5eb5f53e-67a6-49da-a2b2-1ec8819096c4) |
| **KV Namespace** | `CACHE` | 06210ad89e95487ea7ff93f521af2996 |
| **Service Binding** | `ENGINE_RUNTIME` | `echo-engine-runtime` |
| **Service Binding** | `SHARED_BRAIN` | `echo-shared-brain` |

### Cross-Database Access

The Worker binds two separate D1 databases simultaneously:

- **`DB` (echo-graph-rag)** -- The graph's own storage for nodes, edges, communities, and build logs
- **`DOCTRINES_DB` (echo-engine-doctrines)** -- Read-only access to the doctrine corpus (30,626 doctrines across 674 engines), used during graph builds and for doctrine content retrieval during queries

This cross-database pattern avoids duplicating the doctrine corpus into the graph database while providing direct D1 access with zero HTTP overhead.

### D1 Query Patterns

The Worker uses `INSTR()` instead of `LIKE` for substring matching:

```sql
-- Instead of: WHERE label LIKE '%term%' (can trigger D1 complexity errors on large tables)
-- We use:
WHERE INSTR(LOWER(label), LOWER(?)) > 0
```

This pattern is functionally equivalent but avoids the `LIKE too complex` error that D1 can throw on tables with 300K+ rows.

### Secrets

| Secret | Purpose |
|--------|---------|
| *None required* | All authentication is handled by service bindings and D1 cross-database access |

The Worker uses Cloudflare service bindings for inter-worker communication, which require no API keys. The `X-Echo-API-Key` header is accepted by the CORS middleware but not currently enforced on read endpoints.

---

## Deployment

### Prerequisites

- [Node.js](https://nodejs.org/) >= 18
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/) >= 3.99
- Cloudflare account with Workers, D1, and KV access

### Setup

```bash
# Clone the repository
git clone https://github.com/bobmcwilliams4/echo-graph-rag.git
cd echo-graph-rag

# Install dependencies
npm install

# Create the D1 database (if not already created)
npm run db:create

# Run the schema migration
npm run db:migrate

# Deploy to Cloudflare Workers
npm run deploy
```

### Local Development

```bash
# Start local dev server (uses local D1 SQLite)
npm run dev

# Run schema against local D1
npm run db:migrate-local
```

### Building the Graph

After deployment, populate the graph by running the build endpoint in chunks:

```bash
# Full rebuild (chunk 1)
curl -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/build \
  -H "Content-Type: application/json" \
  -d '{"force_rebuild": true, "max_doctrines": 3000}'

# Continue with subsequent chunks using next_offset from each response
# until has_more is false
```

Alternatively, script the full build:

```bash
#!/bin/bash
OFFSET=0
HAS_MORE=true
REBUILD=true

while [ "$HAS_MORE" = "true" ]; do
  BODY="{\"max_doctrines\": 3000, \"start_offset\": $OFFSET"
  if [ "$REBUILD" = "true" ]; then
    BODY="$BODY, \"force_rebuild\": true"
    REBUILD=false
  fi
  BODY="$BODY}"

  RESPONSE=$(curl -s -X POST https://echo-graph-rag.bmcii1976.workers.dev/graph/build \
    -H "Content-Type: application/json" \
    -d "$BODY")

  echo "$RESPONSE" | python -m json.tool

  HAS_MORE=$(echo "$RESPONSE" | python -c "import sys,json; print(json.load(sys.stdin).get('has_more','false'))" 2>/dev/null || echo "false")
  OFFSET=$(echo "$RESPONSE" | python -c "import sys,json; print(json.load(sys.stdin).get('next_offset',0))" 2>/dev/null || echo "0")

  echo "Next offset: $OFFSET, has_more: $HAS_MORE"
done

echo "Graph build complete."
```

---

## Project Structure

```
echo-graph-rag/
  src/
    index.ts          # Hono app with all endpoints and graph processing engine (1,968 lines)
    types.ts          # TypeScript type definitions for all graph primitives and API contracts (216 lines)
  schema.sql          # D1 schema: nodes, edges, communities, build_log + indexes (58 lines)
  wrangler.toml       # Cloudflare Worker configuration with D1, KV, and service bindings
  package.json        # Dependencies: hono, wrangler, @cloudflare/workers-types, typescript
  tsconfig.json       # TypeScript config targeting ES2022 with strict mode
  README.md           # This file
```

---

## License

MIT License

Copyright (c) 2026 Echo Prime Technologies

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
