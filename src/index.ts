// ═══════════════════════════════════════════════════════════════════════════════
// ECHO GRAPH RAG — Knowledge Graph + Retrieval-Augmented Generation
// GraphRAG across 674 ECHO engines and 30,626 doctrines
// Enables cross-domain reasoning no single engine can provide alone
// ═══════════════════════════════════════════════════════════════════════════════

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type {
  Env,
  GraphNode,
  GraphEdge,
  Community,
  GraphBuildRequest,
  GraphBuildResponse,
  GraphQueryRequest,
  GraphQueryResponse,
  GraphStats,
  DomainInfo,
  ConnectionPath,
  TraverseRequest,
  TraverseResponse,
  DoctrineResult,
  CrossDomainInsight,
  EngineDoctrine,
  ExtractedEntity,
  ExtractedEdge,
  NodeType,
  EdgeRelationship,
} from './types';

const app = new Hono<{ Bindings: Env }>();

// ── Middleware ─────────────────────────────────────────────────────────────────

app.use('*', cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'X-Echo-API-Key'],
}));

// ── Constants ─────────────────────────────────────────────────────────────────

const CACHE_TTL_SECONDS = 300; // 5 min cache
const MAX_BATCH_SIZE = 500;
const MAX_HOPS = 5;
const MAX_RESULTS = 50;
const QUERY_TIME_BUDGET_MS = 8000;    // Bail out with partial results after 8s (Worker CPU limit ~30s)
const TRAVERSE_TIME_BUDGET_MS = 10000; // 10s for explicit traversal
const EXPLAIN_TIME_BUDGET_MS = 8000;   // 8s for explain path finding
const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'with', 'by', 'from', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would',
  'could', 'should', 'may', 'might', 'shall', 'can', 'that', 'which',
  'who', 'whom', 'this', 'these', 'those', 'it', 'its', 'not', 'no',
  'nor', 'as', 'if', 'then', 'than', 'too', 'very', 'just', 'about',
  'also', 'into', 'over', 'after', 'before', 'between', 'under', 'above',
  'such', 'each', 'every', 'all', 'any', 'both', 'few', 'more', 'most',
  'other', 'some', 'only', 'same', 'so', 'what', 'how', 'when', 'where',
  'why', 'while', 'during', 'through', 'because', 'since', 'until',
]);

// ── Utility Functions ─────────────────────────────────────────────────────────

function normalizeText(text: string): string {
  return text.toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/\s+/g, ' ');
}

function generateNodeId(label: string, type: string, domain: string): string {
  const normalized = normalizeText(label);
  return `${type}:${domain}:${normalized}`.replace(/\s+/g, '_').substring(0, 200);
}

function extractKeywords(text: string): string[] {
  const words = normalizeText(text).split(/\s+/);
  return words.filter(w => w.length > 2 && !STOP_WORDS.has(w));
}

function extractNgrams(text: string, n: number): string[] {
  const words = extractKeywords(text);
  const ngrams: string[] = [];
  for (let i = 0; i <= words.length - n; i++) {
    ngrams.push(words.slice(i, i + n).join(' '));
  }
  return ngrams;
}

function cosineSimilarity(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const denominator = Math.sqrt(setA.size) * Math.sqrt(setB.size);
  return denominator === 0 ? 0 : intersection / denominator;
}

function jsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function dbNodeToGraphNode(row: Record<string, unknown>): GraphNode {
  return {
    id: row.id as string,
    label: row.label as string,
    type: row.type as NodeType,
    domain: row.domain as string | null,
    properties: jsonParse<Record<string, unknown>>(row.properties as string, {}),
    doctrine_ids: jsonParse<string[]>(row.doctrine_ids as string, []),
    weight: (row.weight as number) || 1.0,
    created_at: row.created_at as string,
    updated_at: (row.updated_at as string) || (row.created_at as string),
  };
}

function dbEdgeToGraphEdge(row: Record<string, unknown>): GraphEdge {
  return {
    id: row.id as number,
    source_id: row.source_id as string,
    target_id: row.target_id as string,
    relationship: row.relationship as EdgeRelationship,
    weight: (row.weight as number) || 1.0,
    properties: jsonParse<Record<string, unknown>>(row.properties as string, {}),
    created_at: row.created_at as string,
  };
}

// ── Entity Extraction Engine ──────────────────────────────────────────────────

function extractEntitiesFromDoctrine(doctrine: EngineDoctrine): ExtractedEntity[] {
  const entities: ExtractedEntity[] = [];
  const domain = doctrine.domain || 'unknown';
  const docId = doctrine.id;

  // 1. Topic as primary concept
  if (doctrine.topic) {
    entities.push({
      id: generateNodeId(doctrine.topic, 'concept', domain),
      label: doctrine.topic,
      type: 'concept',
      domain,
      source_doctrine_id: docId,
      context: doctrine.conclusion_template || '',
    });
  }

  // 2. Keywords as concept nodes
  if (doctrine.keywords && Array.isArray(doctrine.keywords)) {
    for (const kw of doctrine.keywords) {
      if (kw && kw.length > 2) {
        entities.push({
          id: generateNodeId(kw, 'keyword', domain),
          label: kw,
          type: 'keyword',
          domain,
          source_doctrine_id: docId,
          context: doctrine.topic || '',
        });
      }
    }
  }

  // 3. Primary authorities as authority nodes
  if (doctrine.primary_authority && Array.isArray(doctrine.primary_authority)) {
    for (const auth of doctrine.primary_authority) {
      if (auth && auth.length > 2) {
        const authDomain = 'authority';
        entities.push({
          id: generateNodeId(auth, 'authority', authDomain),
          label: auth,
          type: 'authority',
          domain: authDomain,
          source_doctrine_id: docId,
          context: doctrine.topic || '',
        });
      }
    }
  }

  // 4. Controlling precedent as precedent nodes
  if (doctrine.controlling_precedent && doctrine.controlling_precedent.length > 3) {
    entities.push({
      id: generateNodeId(doctrine.controlling_precedent, 'precedent', domain),
      label: doctrine.controlling_precedent,
      type: 'precedent',
      domain,
      source_doctrine_id: docId,
      context: doctrine.topic || '',
    });
  }

  // 5. Key factors as concept nodes
  if (doctrine.key_factors && Array.isArray(doctrine.key_factors)) {
    for (const factor of doctrine.key_factors) {
      if (factor && factor.length > 5) {
        entities.push({
          id: generateNodeId(factor, 'concept', domain),
          label: factor,
          type: 'concept',
          domain,
          source_doctrine_id: docId,
          context: doctrine.topic || '',
        });
      }
    }
  }

  // 6. Entity scope as entity node
  if (doctrine.entity_scope && doctrine.entity_scope.length > 2) {
    entities.push({
      id: generateNodeId(doctrine.entity_scope, 'entity', domain),
      label: doctrine.entity_scope,
      type: 'entity',
      domain,
      source_doctrine_id: docId,
      context: doctrine.topic || '',
    });
  }

  // 7. Domain itself as a domain node
  entities.push({
    id: generateNodeId(domain, 'domain', domain),
    label: domain,
    type: 'domain',
    domain,
    source_doctrine_id: docId,
    context: `Domain: ${domain}`,
  });

  // 8. Extract legal code references from conclusion_template and reasoning_framework
  const legalCodePattern = /(?:IRC|26\s*U\.?S\.?C\.?|I\.?R\.?C\.?)\s*(?:(?:Section|Sec\.?|§)\s*)?(\d+[A-Za-z]?(?:\([a-z0-9]+\))*)/gi;
  const combinedText = `${doctrine.conclusion_template || ''} ${doctrine.reasoning_framework || ''}`;
  const codeMatches = combinedText.matchAll(legalCodePattern);
  for (const match of codeMatches) {
    const code = match[0].trim();
    if (code.length > 3) {
      entities.push({
        id: generateNodeId(code, 'legal_code', 'tax_code'),
        label: code,
        type: 'legal_code',
        domain: 'tax_code',
        source_doctrine_id: docId,
        context: doctrine.topic || '',
      });
    }
  }

  // 9. Extract regulation references (CFR, Treas. Reg.)
  const regPattern = /(?:Treas\.?\s*Reg\.?|Treasury\s*Regulation|26\s*C\.?F\.?R\.?)\s*(?:Section|Sec\.?|§)?\s*([\d.]+(?:\([a-z0-9]+\))*)/gi;
  const regMatches = combinedText.matchAll(regPattern);
  for (const match of regMatches) {
    const reg = match[0].trim();
    if (reg.length > 5) {
      entities.push({
        id: generateNodeId(reg, 'legal_code', 'regulation'),
        label: reg,
        type: 'legal_code',
        domain: 'regulation',
        source_doctrine_id: docId,
        context: doctrine.topic || '',
      });
    }
  }

  return entities;
}

function extractEdgesFromDoctrine(
  doctrine: EngineDoctrine,
  entities: ExtractedEntity[]
): ExtractedEdge[] {
  const edges: ExtractedEdge[] = [];
  const docId = doctrine.id;

  // Create co-occurrence edges between all entities from the same doctrine
  for (let i = 0; i < entities.length; i++) {
    for (let j = i + 1; j < entities.length; j++) {
      const a = entities[i];
      const b = entities[j];

      // Skip self-loops and domain-to-domain
      if (a.id === b.id) continue;
      if (a.type === 'domain' && b.type === 'domain') continue;

      let relationship: EdgeRelationship = 'co_occurs';
      let weight = 0.5;

      // Concept-to-authority = cites
      if ((a.type === 'concept' && b.type === 'authority') ||
          (a.type === 'authority' && b.type === 'concept')) {
        relationship = 'cites';
        weight = 0.8;
      }

      // Concept-to-legal_code = cites
      if ((a.type === 'concept' && b.type === 'legal_code') ||
          (a.type === 'legal_code' && b.type === 'concept')) {
        relationship = 'cites';
        weight = 0.9;
      }

      // Keyword-to-concept = specializes
      if (a.type === 'keyword' && b.type === 'concept') {
        relationship = 'specializes';
        weight = 0.6;
      }
      if (a.type === 'concept' && b.type === 'keyword') {
        relationship = 'generalizes';
        weight = 0.6;
      }

      // Domain-to-concept = related_to
      if (a.type === 'domain' || b.type === 'domain') {
        relationship = 'related_to';
        weight = 0.3;
      }

      // Cross-domain entities get a bridge relationship
      if (a.domain !== b.domain && a.type !== 'domain' && b.type !== 'domain') {
        relationship = 'bridges';
        weight = 1.0;
      }

      edges.push({
        source_id: a.id,
        target_id: b.id,
        relationship,
        weight,
        doctrine_id: docId,
      });
    }
  }

  return edges;
}

// ── Cross-Doctrine Edge Detection ─────────────────────────────────────────────

function findCrossDoctrineEdges(
  nodeMap: Map<string, { doctrineIds: Set<string>; domains: Set<string> }>
): ExtractedEdge[] {
  const crossEdges: ExtractedEdge[] = [];
  const nodeIds = Array.from(nodeMap.keys());

  // Find nodes that appear across multiple doctrines -- they are connectors
  for (let i = 0; i < nodeIds.length; i++) {
    const nodeA = nodeMap.get(nodeIds[i])!;
    if (nodeA.doctrineIds.size < 2) continue;

    for (let j = i + 1; j < nodeIds.length; j++) {
      const nodeB = nodeMap.get(nodeIds[j])!;
      if (nodeB.doctrineIds.size < 2) continue;

      // Check if they share doctrines (co-referenced)
      let sharedDoctrines = 0;
      for (const dId of nodeA.doctrineIds) {
        if (nodeB.doctrineIds.has(dId)) sharedDoctrines++;
      }

      if (sharedDoctrines > 0) {
        // Check if cross-domain
        const domainsA = Array.from(nodeA.domains);
        const domainsB = Array.from(nodeB.domains);
        const crossDomain = !domainsA.some(d => domainsB.includes(d));

        crossEdges.push({
          source_id: nodeIds[i],
          target_id: nodeIds[j],
          relationship: crossDomain ? 'bridges' : 'related_to',
          weight: Math.min(sharedDoctrines * 0.3, 2.0),
          doctrine_id: `cross:${sharedDoctrines}`,
        });
      }
    }

    // Cap to prevent quadratic blowup on highly-connected nodes
    if (crossEdges.length > 50000) break;
  }

  return crossEdges;
}

// ── Doctrine Fetcher (Direct D1 Access) ──────────────────────────────────────

function parseDomain(engineId: string): string {
  // Extract domain prefix from engine_id: ACCT01 -> ACCT, LG01 -> LG, TX14 -> TX
  return engineId.replace(/\d+$/, '').toLowerCase();
}

function parseJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    // Not JSON — treat as comma-separated or single value
    return raw.includes(',') ? raw.split(',').map(s => s.trim()).filter(Boolean) : [raw];
  }
}

function d1RowToDoctrine(row: Record<string, unknown>): EngineDoctrine {
  const engineId = (row.engine_id as string) || '';
  return {
    id: String(row.id || ''),
    engine_id: engineId,
    domain: parseDomain(engineId),
    topic: (row.topic as string) || '',
    keywords: parseJsonArray(row.keywords as string | null),
    conclusion_template: (row.conclusion as string) || '',
    reasoning_framework: (row.reasoning as string) || '',
    key_factors: parseJsonArray(row.key_factors as string | null),
    primary_authority: parseJsonArray(row.authorities as string | null),
    controlling_precedent: '',
    confidence: (row.confidence as string) || 'DEFENSIBLE',
    entity_scope: '',
    burden_holder: '',
    adversary_position: '',
    counter_arguments: [],
    resolution_strategy: '',
  };
}

async function fetchDoctrines(
  env: Env,
  offset: number,
  limit: number
): Promise<{ doctrines: EngineDoctrine[]; total: number }> {
  try {
    // Direct D1 query — no HTTP overhead, no missing endpoints
    const [countRes, dataRes] = await Promise.all([
      env.DOCTRINES_DB.prepare('SELECT COUNT(*) as cnt FROM doctrines').first<{ cnt: number }>(),
      env.DOCTRINES_DB.prepare(
        'SELECT id, engine_id, topic, keywords, conclusion, reasoning, key_factors, authorities, confidence FROM doctrines ORDER BY id LIMIT ? OFFSET ?'
      ).bind(limit, offset).all(),
    ]);

    const total = countRes?.cnt || 0;
    const doctrines = (dataRes.results || []).map(row => d1RowToDoctrine(row as Record<string, unknown>));
    return { doctrines, total };
  } catch (err) {
    console.error('Failed to fetch doctrines from D1:', err);
    return { doctrines: [], total: 0 };
  }
}

async function fetchDoctrineById(
  env: Env,
  doctrineId: string
): Promise<EngineDoctrine | null> {
  try {
    // Try numeric ID first
    const numId = parseInt(doctrineId, 10);
    if (!isNaN(numId)) {
      const row = await env.DOCTRINES_DB.prepare(
        'SELECT id, engine_id, topic, keywords, conclusion, reasoning, key_factors, authorities, confidence FROM doctrines WHERE id = ?'
      ).bind(numId).first();
      if (row) return d1RowToDoctrine(row as Record<string, unknown>);
    }

    // Try by topic substring
    const row = await env.DOCTRINES_DB.prepare(
      'SELECT id, engine_id, topic, keywords, conclusion, reasoning, key_factors, authorities, confidence FROM doctrines WHERE INSTR(LOWER(topic), LOWER(?)) > 0 LIMIT 1'
    ).bind(doctrineId).first();
    if (row) return d1RowToDoctrine(row as Record<string, unknown>);

    return null;
  } catch {
    return null;
  }
}

// ── Community Detection (Label Propagation) ───────────────────────────────────

async function detectCommunities(db: D1Database): Promise<number> {
  // Simplified label propagation: group nodes that share many edges
  // 1. Get all edges with decent weight
  const edgeResult = await db.prepare(
    `SELECT source_id, target_id, weight FROM edges WHERE weight >= 0.5 ORDER BY weight DESC LIMIT 10000`
  ).all();

  if (!edgeResult.results || edgeResult.results.length === 0) return 0;

  // 2. Build adjacency list
  const adjacency = new Map<string, Map<string, number>>();
  for (const row of edgeResult.results) {
    const s = row.source_id as string;
    const t = row.target_id as string;
    const w = (row.weight as number) || 1.0;

    if (!adjacency.has(s)) adjacency.set(s, new Map());
    if (!adjacency.has(t)) adjacency.set(t, new Map());
    adjacency.get(s)!.set(t, w);
    adjacency.get(t)!.set(s, w);
  }

  // 3. Label propagation (5 iterations)
  const labels = new Map<string, number>();
  let labelCounter = 0;
  for (const nodeId of adjacency.keys()) {
    labels.set(nodeId, labelCounter++);
  }

  for (let iter = 0; iter < 5; iter++) {
    const nodeIds = Array.from(adjacency.keys());
    // Shuffle for non-deterministic propagation
    for (let i = nodeIds.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [nodeIds[i], nodeIds[j]] = [nodeIds[j], nodeIds[i]];
    }

    for (const nodeId of nodeIds) {
      const neighbors = adjacency.get(nodeId);
      if (!neighbors || neighbors.size === 0) continue;

      // Weighted vote from neighbors
      const votes = new Map<number, number>();
      for (const [neighbor, weight] of neighbors) {
        const nlabel = labels.get(neighbor);
        if (nlabel !== undefined) {
          votes.set(nlabel, (votes.get(nlabel) || 0) + weight);
        }
      }

      // Pick label with max vote
      let maxVote = -1;
      let bestLabel = labels.get(nodeId)!;
      for (const [label, vote] of votes) {
        if (vote > maxVote) {
          maxVote = vote;
          bestLabel = label;
        }
      }
      labels.set(nodeId, bestLabel);
    }
  }

  // 4. Group by label -> communities
  const communityMap = new Map<number, string[]>();
  for (const [nodeId, label] of labels) {
    if (!communityMap.has(label)) communityMap.set(label, []);
    communityMap.get(label)!.push(nodeId);
  }

  // 5. Filter communities with >= 3 members, store to D1
  await db.prepare('DELETE FROM communities').run();

  let communitiesFound = 0;
  const stmts: D1PreparedStatement[] = [];

  for (const [, members] of communityMap) {
    if (members.length < 3) continue;

    // Get domains for this community
    const placeholders = members.slice(0, 50).map(() => '?').join(',');
    const domainResult = await db.prepare(
      `SELECT DISTINCT domain FROM nodes WHERE id IN (${placeholders}) AND domain IS NOT NULL`
    ).bind(...members.slice(0, 50)).all();
    const domains = domainResult.results?.map(r => r.domain as string) || [];

    // Get labels for naming
    const labelResult = await db.prepare(
      `SELECT label FROM nodes WHERE id IN (${placeholders}) AND type = 'concept' ORDER BY weight DESC LIMIT 3`
    ).bind(...members.slice(0, 50)).all();
    const topLabels = labelResult.results?.map(r => r.label as string) || [];
    const communityName = topLabels.length > 0 ? topLabels.join(' + ') : `Community ${communitiesFound + 1}`;

    const summary = `Cluster of ${members.length} connected concepts across domains: ${domains.join(', ')}. ` +
      `Key topics: ${topLabels.join(', ')}.`;

    // Calculate density
    let internalEdges = 0;
    if (members.length <= 50) {
      const memberSet = new Set(members);
      for (const m of members) {
        const neighbors = adjacency.get(m);
        if (neighbors) {
          for (const [n] of neighbors) {
            if (memberSet.has(n)) internalEdges++;
          }
        }
      }
      internalEdges = internalEdges / 2; // undirected
    }
    const maxEdges = (members.length * (members.length - 1)) / 2;
    const density = maxEdges > 0 ? internalEdges / maxEdges : 0;

    stmts.push(
      db.prepare(
        `INSERT INTO communities (name, node_ids, summary, domains, size, density) VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(
        communityName,
        JSON.stringify(members.slice(0, 500)),
        summary,
        JSON.stringify(domains),
        members.length,
        Math.round(density * 1000) / 1000,
      )
    );
    communitiesFound++;

    // Batch insert every 20 communities
    if (stmts.length >= 20) {
      await db.batch(stmts.splice(0, stmts.length));
    }
  }

  if (stmts.length > 0) {
    await db.batch(stmts);
  }

  return communitiesFound;
}

// ═══════════════════════════════════════════════════════════════════════════════
// ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════════

// ── Health ────────────────────────────────────────────────────────────────────

app.get('/health', async (c) => {
  const db = c.env.DB;
  let nodeCount = 0;
  let edgeCount = 0;
  try {
    const nRes = await db.prepare('SELECT COUNT(*) as cnt FROM nodes').first<{ cnt: number }>();
    const eRes = await db.prepare('SELECT COUNT(*) as cnt FROM edges').first<{ cnt: number }>();
    nodeCount = nRes?.cnt || 0;
    edgeCount = eRes?.cnt || 0;
  } catch {
    // Tables may not exist yet
  }

  return c.json({
    status: 'healthy',
    service: 'echo-graph-rag',
    version: '1.0.0',
    graph: {
      nodes: nodeCount,
      edges: edgeCount,
    },
    uptime: Date.now(),
    environment: c.env.ENVIRONMENT,
  });
});

// ── GET /graph/stats ──────────────────────────────────────────────────────────

app.get('/graph/stats', async (c) => {
  const db = c.env.DB;
  const cache = c.env.CACHE;

  // Check cache
  const cached = await cache.get('graph:stats', 'json');
  if (cached) return c.json(cached);

  try {
    const [
      nodeCountRes,
      edgeCountRes,
      communityCountRes,
      nodeTypeRes,
      edgeRelRes,
      topNodesRes,
      crossDomainRes,
      domainNodeRes,
      lastBuildRes,
    ] = await Promise.all([
      db.prepare('SELECT COUNT(*) as cnt FROM nodes').first<{ cnt: number }>(),
      db.prepare('SELECT COUNT(*) as cnt FROM edges').first<{ cnt: number }>(),
      db.prepare('SELECT COUNT(*) as cnt FROM communities').first<{ cnt: number }>(),
      db.prepare('SELECT type, COUNT(*) as cnt FROM nodes GROUP BY type').all(),
      db.prepare('SELECT relationship, COUNT(*) as cnt FROM edges GROUP BY relationship').all(),
      db.prepare(`
        SELECT n.id, n.label, COUNT(e.id) as connections
        FROM nodes n
        LEFT JOIN edges e ON (e.source_id = n.id OR e.target_id = n.id)
        GROUP BY n.id
        ORDER BY connections DESC
        LIMIT 20
      `).all(),
      db.prepare(`
        SELECT COUNT(*) as cnt FROM edges e
        JOIN nodes n1 ON e.source_id = n1.id
        JOIN nodes n2 ON e.target_id = n2.id
        WHERE n1.domain != n2.domain AND n1.domain IS NOT NULL AND n2.domain IS NOT NULL
      `).first<{ cnt: number }>(),
      db.prepare('SELECT domain, COUNT(*) as cnt FROM nodes WHERE domain IS NOT NULL GROUP BY domain').all(),
      db.prepare('SELECT created_at FROM build_log ORDER BY id DESC LIMIT 1').first<{ created_at: string }>(),
    ]);

    const totalNodes = nodeCountRes?.cnt || 0;
    const totalEdges = edgeCountRes?.cnt || 0;

    const nodeTypeDist: Record<string, number> = {};
    for (const row of (nodeTypeRes.results || [])) {
      nodeTypeDist[row.type as string] = row.cnt as number;
    }

    const edgeRelDist: Record<string, number> = {};
    for (const row of (edgeRelRes.results || [])) {
      edgeRelDist[row.relationship as string] = row.cnt as number;
    }

    const domainDist: Record<string, { nodes: number; edges: number }> = {};
    for (const row of (domainNodeRes.results || [])) {
      const d = row.domain as string;
      domainDist[d] = { nodes: row.cnt as number, edges: 0 };
    }

    const mostConnected = (topNodesRes.results || []).map(r => ({
      id: r.id as string,
      label: r.label as string,
      connections: r.connections as number,
    }));

    const avgDegree = totalNodes > 0 ? (2 * totalEdges) / totalNodes : 0;
    const maxPossibleEdges = (totalNodes * (totalNodes - 1)) / 2;
    const density = maxPossibleEdges > 0 ? totalEdges / maxPossibleEdges : 0;

    const stats: GraphStats = {
      total_nodes: totalNodes,
      total_edges: totalEdges,
      total_communities: communityCountRes?.cnt || 0,
      node_type_distribution: nodeTypeDist,
      edge_relationship_distribution: edgeRelDist,
      domain_distribution: domainDist,
      most_connected_nodes: mostConnected,
      cross_domain_edge_count: crossDomainRes?.cnt || 0,
      avg_degree: Math.round(avgDegree * 100) / 100,
      density: Math.round(density * 10000) / 10000,
      last_build: lastBuildRes?.created_at || null,
    };

    await cache.put('graph:stats', JSON.stringify(stats), { expirationTtl: CACHE_TTL_SECONDS });
    return c.json(stats);
  } catch (err) {
    return c.json({ error: 'Failed to compute stats', details: String(err) }, 500);
  }
});

// ── GET /graph/domains ────────────────────────────────────────────────────────

app.get('/graph/domains', async (c) => {
  const db = c.env.DB;

  try {
    const domainResult = await db.prepare(`
      SELECT domain, COUNT(*) as node_count
      FROM nodes
      WHERE domain IS NOT NULL
      GROUP BY domain
      ORDER BY node_count DESC
    `).all();

    const domains: DomainInfo[] = [];

    for (const row of (domainResult.results || [])) {
      const domain = row.domain as string;

      // Get edge count for this domain
      const edgeRes = await db.prepare(`
        SELECT COUNT(*) as cnt FROM edges e
        JOIN nodes n ON (e.source_id = n.id OR e.target_id = n.id)
        WHERE n.domain = ?
      `).bind(domain).first<{ cnt: number }>();

      // Get top concepts
      const conceptRes = await db.prepare(`
        SELECT label FROM nodes
        WHERE domain = ? AND type IN ('concept', 'keyword')
        ORDER BY weight DESC
        LIMIT 5
      `).bind(domain).all();

      // Get connected domains
      const connRes = await db.prepare(`
        SELECT DISTINCT n2.domain FROM edges e
        JOIN nodes n1 ON e.source_id = n1.id
        JOIN nodes n2 ON e.target_id = n2.id
        WHERE n1.domain = ? AND n2.domain != ? AND n2.domain IS NOT NULL
        LIMIT 10
      `).bind(domain, domain).all();

      domains.push({
        domain,
        node_count: row.node_count as number,
        edge_count: edgeRes?.cnt || 0,
        top_concepts: (conceptRes.results || []).map(r => r.label as string),
        connected_domains: (connRes.results || []).map(r => r.domain as string),
      });
    }

    return c.json({ domains, total: domains.length });
  } catch (err) {
    return c.json({ error: 'Failed to list domains', details: String(err) }, 500);
  }
});

// ── GET /graph/node/:id ───────────────────────────────────────────────────────

app.get('/graph/node/:id', async (c) => {
  const db = c.env.DB;
  const nodeId = decodeURIComponent(c.req.param('id'));

  try {
    const nodeRow = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(nodeId).first();
    if (!nodeRow) return c.json({ error: 'Node not found' }, 404);

    const node = dbNodeToGraphNode(nodeRow as Record<string, unknown>);

    // Get edges
    const edgeResult = await db.prepare(`
      SELECT * FROM edges WHERE source_id = ? OR target_id = ? ORDER BY weight DESC LIMIT 100
    `).bind(nodeId, nodeId).all();

    const edges = (edgeResult.results || []).map(r => dbEdgeToGraphEdge(r as Record<string, unknown>));

    // Get connected nodes
    const connectedIds = new Set<string>();
    for (const e of edges) {
      if (e.source_id !== nodeId) connectedIds.add(e.source_id);
      if (e.target_id !== nodeId) connectedIds.add(e.target_id);
    }

    let connectedNodes: GraphNode[] = [];
    if (connectedIds.size > 0) {
      const ids = Array.from(connectedIds).slice(0, 50);
      const placeholders = ids.map(() => '?').join(',');
      const connResult = await db.prepare(
        `SELECT * FROM nodes WHERE id IN (${placeholders})`
      ).bind(...ids).all();
      connectedNodes = (connResult.results || []).map(r => dbNodeToGraphNode(r as Record<string, unknown>));
    }

    return c.json({
      node,
      edges,
      connected_nodes: connectedNodes,
      connection_count: edges.length,
    });
  } catch (err) {
    return c.json({ error: 'Failed to fetch node', details: String(err) }, 500);
  }
});

// ── GET /graph/connections/:domain1/:domain2 ──────────────────────────────────

app.get('/graph/connections/:domain1/:domain2', async (c) => {
  const db = c.env.DB;
  const domain1 = decodeURIComponent(c.req.param('domain1'));
  const domain2 = decodeURIComponent(c.req.param('domain2'));

  try {
    // Find direct cross-domain edges
    const directEdges = await db.prepare(`
      SELECT e.*, n1.label as source_label, n1.domain as source_domain,
             n2.label as target_label, n2.domain as target_domain
      FROM edges e
      JOIN nodes n1 ON e.source_id = n1.id
      JOIN nodes n2 ON e.target_id = n2.id
      WHERE (n1.domain = ? AND n2.domain = ?) OR (n1.domain = ? AND n2.domain = ?)
      ORDER BY e.weight DESC
      LIMIT 50
    `).bind(domain1, domain2, domain2, domain1).all();

    // Find bridging nodes (nodes with edges to both domains)
    const bridgingNodes = await db.prepare(`
      SELECT DISTINCT n.id, n.label, n.type, n.domain, n.weight, n.doctrine_ids
      FROM nodes n
      JOIN edges e1 ON (e1.source_id = n.id OR e1.target_id = n.id)
      JOIN nodes n1 ON (CASE WHEN e1.source_id = n.id THEN e1.target_id ELSE e1.source_id END) = n1.id
      JOIN edges e2 ON (e2.source_id = n.id OR e2.target_id = n.id)
      JOIN nodes n2 ON (CASE WHEN e2.source_id = n.id THEN e2.target_id ELSE e2.source_id END) = n2.id
      WHERE n1.domain = ? AND n2.domain = ? AND n.id != n1.id AND n.id != n2.id
      LIMIT 20
    `).bind(domain1, domain2).all();

    // Get bridging doctrine IDs
    const bridgingDoctrineIds = new Set<string>();
    for (const node of (bridgingNodes.results || [])) {
      const docIds = jsonParse<string[]>(node.doctrine_ids as string, []);
      for (const id of docIds) bridgingDoctrineIds.add(id);
    }

    const result: ConnectionPath = {
      from_domain: domain1,
      to_domain: domain2,
      shortest_path: (bridgingNodes.results || []).map(r => dbNodeToGraphNode(r as Record<string, unknown>)),
      bridging_edges: (directEdges.results || []).map(r => dbEdgeToGraphEdge(r as Record<string, unknown>)),
      bridging_doctrines: [],
      total_paths: (directEdges.results?.length || 0) + (bridgingNodes.results?.length || 0),
    };

    return c.json(result);
  } catch (err) {
    return c.json({ error: 'Failed to find connections', details: String(err) }, 500);
  }
});

// ── POST /graph/build ─────────────────────────────────────────────────────────

app.post('/graph/build', async (c) => {
  const db = c.env.DB;
  const cache = c.env.CACHE;
  const startTime = Date.now();

  let body: GraphBuildRequest = {};
  try {
    body = await c.req.json<GraphBuildRequest>();
  } catch {
    // defaults
  }

  const forceRebuild = body.force_rebuild ?? false;
  const filterDomains = body.domains || null;
  const batchSize = Math.min(body.batch_size || MAX_BATCH_SIZE, MAX_BATCH_SIZE);
  const maxDoctrines = Math.min(body.max_doctrines || 3000, 5000); // safe limit per invocation
  const startOffset = body.start_offset || 0;

  try {
    // Log build start
    const buildLog = await db.prepare(
      `INSERT INTO build_log (action, status) VALUES (?, 'running') RETURNING id`
    ).bind(forceRebuild ? 'rebuild' : 'incremental').first<{ id: number }>();
    const buildId = buildLog?.id || 0;

    // Clear existing data on rebuild (only on first chunk)
    if (forceRebuild && startOffset === 0) {
      await db.batch([
        db.prepare('DELETE FROM edges'),
        db.prepare('DELETE FROM nodes'),
        db.prepare('DELETE FROM communities'),
      ]);
    }

    // Fetch doctrines in batches
    let offset = startOffset;
    let totalDoctrines = 0;
    let allEntities: ExtractedEntity[] = [];
    let allEdges: ExtractedEdge[] = [];
    const nodeMap = new Map<string, { doctrineIds: Set<string>; domains: Set<string> }>();
    let totalFetched = 0;

    while (totalFetched < maxDoctrines) {
      const fetchLimit = Math.min(batchSize, maxDoctrines - totalFetched);
      const { doctrines, total } = await fetchDoctrines(c.env, offset, fetchLimit);
      if (totalDoctrines === 0) totalDoctrines = total;
      if (doctrines.length === 0) break;

      for (const doctrine of doctrines) {
        // Filter by domain if requested
        if (filterDomains && !filterDomains.includes(doctrine.domain)) continue;

        const entities = extractEntitiesFromDoctrine(doctrine);
        const edges = extractEdgesFromDoctrine(doctrine, entities);

        allEntities.push(...entities);
        allEdges.push(...edges);

        // Track node appearances for cross-doctrine detection
        for (const entity of entities) {
          if (!nodeMap.has(entity.id)) {
            nodeMap.set(entity.id, { doctrineIds: new Set(), domains: new Set() });
          }
          nodeMap.get(entity.id)!.doctrineIds.add(entity.source_doctrine_id);
          nodeMap.get(entity.id)!.domains.add(entity.domain);
        }
      }

      totalFetched += doctrines.length;
      offset += batchSize;
    }

    // Find cross-doctrine edges (only if node count is manageable)
    if (nodeMap.size < 10000) {
      const crossEdges = findCrossDoctrineEdges(nodeMap);
      allEdges.push(...crossEdges);
    }

    // Deduplicate nodes
    const uniqueNodes = new Map<string, ExtractedEntity>();
    const nodeDoctrineIds = new Map<string, Set<string>>();
    for (const entity of allEntities) {
      if (!uniqueNodes.has(entity.id)) {
        uniqueNodes.set(entity.id, entity);
        nodeDoctrineIds.set(entity.id, new Set());
      }
      nodeDoctrineIds.get(entity.id)!.add(entity.source_doctrine_id);
    }

    // Deduplicate edges by source+target+relationship
    const uniqueEdges = new Map<string, ExtractedEdge>();
    for (const edge of allEdges) {
      const key = `${edge.source_id}|${edge.target_id}|${edge.relationship}`;
      const reverseKey = `${edge.target_id}|${edge.source_id}|${edge.relationship}`;
      if (!uniqueEdges.has(key) && !uniqueEdges.has(reverseKey)) {
        uniqueEdges.set(key, edge);
      } else {
        // Strengthen existing edge weight
        const existing = uniqueEdges.get(key) || uniqueEdges.get(reverseKey);
        if (existing) {
          existing.weight = Math.min(existing.weight + 0.1, 3.0);
        }
      }
    }

    // Batch insert nodes into D1
    let nodesCreated = 0;
    const nodeStmts: D1PreparedStatement[] = [];

    for (const [nodeId, entity] of uniqueNodes) {
      const docIds = Array.from(nodeDoctrineIds.get(nodeId) || []);
      const weight = docIds.length; // more doctrines = more important

      nodeStmts.push(
        db.prepare(`
          INSERT OR REPLACE INTO nodes (id, label, type, domain, properties, doctrine_ids, weight, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        `).bind(
          nodeId,
          entity.label,
          entity.type,
          entity.domain,
          JSON.stringify({ context: entity.context }),
          JSON.stringify(docIds.slice(0, 100)),
          weight,
        )
      );

      nodesCreated++;

      // D1 batch limit is ~100 statements
      if (nodeStmts.length >= 80) {
        await db.batch(nodeStmts.splice(0, nodeStmts.length));
      }
    }
    if (nodeStmts.length > 0) {
      await db.batch(nodeStmts);
    }

    // Batch insert edges
    let edgesCreated = 0;
    const edgeStmts: D1PreparedStatement[] = [];

    for (const [, edge] of uniqueEdges) {
      // Verify both nodes exist in our set
      if (!uniqueNodes.has(edge.source_id) || !uniqueNodes.has(edge.target_id)) continue;

      edgeStmts.push(
        db.prepare(`
          INSERT INTO edges (source_id, target_id, relationship, weight, properties)
          VALUES (?, ?, ?, ?, ?)
        `).bind(
          edge.source_id,
          edge.target_id,
          edge.relationship,
          edge.weight,
          JSON.stringify({ doctrine_id: edge.doctrine_id }),
        )
      );

      edgesCreated++;

      if (edgeStmts.length >= 80) {
        await db.batch(edgeStmts.splice(0, edgeStmts.length));
      }
    }
    if (edgeStmts.length > 0) {
      await db.batch(edgeStmts);
    }

    // Detect communities
    const communitiesFound = await detectCommunities(db);

    // Get domains that were connected
    const domainResult = await db.prepare(
      'SELECT DISTINCT domain FROM nodes WHERE domain IS NOT NULL ORDER BY domain'
    ).all();
    const domainsConnected = (domainResult.results || []).map(r => r.domain as string);

    const durationMs = Date.now() - startTime;

    // Update build log
    await db.prepare(`
      UPDATE build_log SET nodes_created = ?, edges_created = ?, communities_found = ?,
        doctrines_processed = ?, duration_ms = ?, status = 'complete'
      WHERE id = ?
    `).bind(nodesCreated, edgesCreated, communitiesFound, totalFetched, durationMs, buildId).run();

    // Invalidate cache
    await cache.delete('graph:stats');

    const nextOffset = startOffset + totalFetched;
    const hasMore = nextOffset < totalDoctrines;

    const response: GraphBuildResponse & { next_offset?: number; has_more?: boolean; total_doctrines?: number } = {
      status: hasMore ? 'partial' : 'complete',
      build_id: buildId,
      nodes_created: nodesCreated,
      edges_created: edgesCreated,
      communities_found: communitiesFound,
      doctrines_processed: totalFetched,
      domains_connected: domainsConnected,
      duration_ms: durationMs,
    };

    if (hasMore) {
      response.next_offset = nextOffset;
      response.has_more = true;
      response.total_doctrines = totalDoctrines;
    }

    return c.json(response);
  } catch (err) {
    const durationMs = Date.now() - startTime;
    try {
      await db.prepare(
        `INSERT INTO build_log (action, status, error, duration_ms) VALUES ('build', 'failed', ?, ?)`
      ).bind(String(err), durationMs).run();
    } catch { /* ignore logging failure */ }

    return c.json({ error: 'Build failed', details: String(err), duration_ms: durationMs }, 500);
  }
});

// ── POST /graph/query ─────────────────────────────────────────────────────────

app.post('/graph/query', async (c) => {
  const db = c.env.DB;

  let body: GraphQueryRequest;
  try {
    body = await c.req.json<GraphQueryRequest>();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  if (!body.query || body.query.trim().length === 0) {
    return c.json({ error: 'Query is required' }, 400);
  }

  const maxHops = Math.min(body.max_hops || 2, MAX_HOPS);
  const maxResults = Math.min(body.max_results || 20, MAX_RESULTS);
  const filterDomains = body.domains || null;
  const includeDoctrines = body.include_doctrines ?? true;

  try {
    // Step 1: Extract keywords from query (single words only for D1 LIKE safety)
    const queryKeywords = extractKeywords(body.query);

    if (queryKeywords.length === 0) {
      return c.json({ error: 'Could not extract meaningful keywords from query' }, 400);
    }

    // Step 2: Find matching nodes via keyword search
    const matchedNodes: GraphNode[] = [];
    const matchedNodeIds = new Set<string>();

    // Search using INSTR() instead of LIKE to avoid D1's "LIKE too complex" error
    // INSTR(label, term) > 0 is functionally equivalent to label LIKE '%term%'
    for (const term of queryKeywords.slice(0, 5)) {
      try {
        const safeTerm = term.replace(/'/g, "''").substring(0, 40);
        if (safeTerm.length < 3) continue;

        let sql: string;
        const binds: (string | number)[] = [safeTerm];

        if (filterDomains && filterDomains.length > 0) {
          const domainPlaceholders = filterDomains.map(() => '?').join(',');
          sql = `SELECT * FROM nodes WHERE INSTR(LOWER(label), LOWER(?)) > 0 AND (domain IN (${domainPlaceholders}) OR domain IS NULL) ORDER BY weight DESC LIMIT 10`;
          binds.push(...filterDomains);
        } else {
          sql = `SELECT * FROM nodes WHERE INSTR(LOWER(label), LOWER(?)) > 0 ORDER BY weight DESC LIMIT 10`;
        }

        const result = await db.prepare(sql).bind(...binds).all();

        for (const row of (result.results || [])) {
          const node = dbNodeToGraphNode(row as Record<string, unknown>);
          if (!matchedNodeIds.has(node.id)) {
            matchedNodeIds.add(node.id);
            matchedNodes.push(node);
          }
        }
      } catch (e) {
        console.error(`Node search failed for term "${term}":`, e);
      }
    }

    // Step 3: Traverse edges up to max_hops (with time budget to prevent CPU timeout)
    const traversedEdges: GraphEdge[] = [];
    const visitedNodeIds = new Set<string>(matchedNodeIds);
    let currentFrontier = new Set<string>(matchedNodeIds);
    let nodesSearched = matchedNodes.length;
    let edgesTraversed = 0;
    let hopsUsed = 0;
    let timedOut = false;
    const queryStartTime = Date.now();

    // Exclude high-degree domain hub nodes from frontier to avoid graph explosion
    // Domain hub nodes (e.g., domain:chem:chem with 13K+ edges) cause massive fan-out
    const hubNodeThreshold = 500; // nodes with >500 edges are considered hubs
    const hubNodeIds = new Set<string>();
    for (const nodeId of currentFrontier) {
      const degreeCheck = await db.prepare(
        'SELECT COUNT(*) as cnt FROM edges WHERE source_id = ? OR target_id = ?'
      ).bind(nodeId, nodeId).first();
      if (degreeCheck && (degreeCheck.cnt as number) > hubNodeThreshold) {
        hubNodeIds.add(nodeId);
      }
    }

    for (let hop = 0; hop < maxHops; hop++) {
      if (currentFrontier.size === 0) break;
      if (Date.now() - queryStartTime > QUERY_TIME_BUDGET_MS) { timedOut = true; break; }

      const nextFrontier = new Set<string>();
      // Tight frontier: max 10 non-hub nodes per hop (was 50)
      const frontierArray = Array.from(currentFrontier)
        .filter(id => !hubNodeIds.has(id))
        .slice(0, 10);

      for (const nodeId of frontierArray) {
        if (Date.now() - queryStartTime > QUERY_TIME_BUDGET_MS) { timedOut = true; break; }

        // Max 8 edges per node (was 20) — high-weight edges carry the most signal
        const edgeResult = await db.prepare(`
          SELECT * FROM edges WHERE source_id = ? OR target_id = ?
          ORDER BY weight DESC LIMIT 8
        `).bind(nodeId, nodeId).all();

        for (const row of (edgeResult.results || [])) {
          const edge = dbEdgeToGraphEdge(row as Record<string, unknown>);
          traversedEdges.push(edge);
          edgesTraversed++;

          const neighborId = edge.source_id === nodeId ? edge.target_id : edge.source_id;
          if (!visitedNodeIds.has(neighborId)) {
            visitedNodeIds.add(neighborId);
            nextFrontier.add(neighborId);
          }
        }
      }

      if (timedOut) break;

      // Fetch newly discovered nodes (max 30)
      if (nextFrontier.size > 0) {
        const newIds = Array.from(nextFrontier).slice(0, 30);
        const placeholders = newIds.map(() => '?').join(',');
        const nodeResult = await db.prepare(
          `SELECT * FROM nodes WHERE id IN (${placeholders})`
        ).bind(...newIds).all();

        for (const row of (nodeResult.results || [])) {
          const node = dbNodeToGraphNode(row as Record<string, unknown>);
          matchedNodes.push(node);
          nodesSearched++;
        }
      }

      currentFrontier = nextFrontier;
      hopsUsed = hop + 1;
    }

    // Step 4: Collect connected doctrines
    const doctrineIdSet = new Set<string>();
    for (const node of matchedNodes) {
      for (const dId of node.doctrine_ids) {
        doctrineIdSet.add(dId);
      }
    }

    const connectedDoctrines: DoctrineResult[] = [];
    if (includeDoctrines && doctrineIdSet.size > 0) {
      // Score and rank doctrines by relevance
      const doctrineScores = new Map<string, number>();
      for (const node of matchedNodes) {
        const nodeRelevance = cosineSimilarity(
          extractKeywords(node.label),
          queryKeywords
        );
        for (const dId of node.doctrine_ids) {
          doctrineScores.set(dId, (doctrineScores.get(dId) || 0) + nodeRelevance + node.weight * 0.1);
        }
      }

      // Get top doctrine IDs sorted by relevance — cap at 10 to stay within time budget
      const doctrineLimit = Math.min(maxResults, 10);
      const sortedDoctrines = Array.from(doctrineScores.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, doctrineLimit);

      for (const [docId, score] of sortedDoctrines) {
        if (Date.now() - queryStartTime > QUERY_TIME_BUDGET_MS) break;

        // Find which nodes reference this doctrine
        const referencingNodes = matchedNodes.filter(n => n.doctrine_ids.includes(docId));
        const connectionPath = referencingNodes.map(n => n.label).slice(0, 5);
        const domain = referencingNodes[0]?.domain || 'unknown';

        // Try to fetch full doctrine content from engine runtime (direct D1)
        const fullDoctrine = await fetchDoctrineById(c.env, docId);

        connectedDoctrines.push({
          doctrine_id: docId,
          engine_id: fullDoctrine?.engine_id || docId.split(':')[0] || 'unknown',
          domain,
          topic: fullDoctrine?.topic || referencingNodes[0]?.label || docId,
          content: fullDoctrine?.conclusion_template || fullDoctrine?.reasoning_framework || '',
          relevance_score: Math.round(score * 100) / 100,
          connection_path: connectionPath,
        });
      }
    }

    // Step 5: Generate cross-domain insights
    const crossDomainInsights: CrossDomainInsight[] = [];
    const domainPairs = new Map<string, { concepts: Set<string>; doctrines: Set<string>; edges: number }>();

    for (const edge of traversedEdges) {
      const sourceNode = matchedNodes.find(n => n.id === edge.source_id);
      const targetNode = matchedNodes.find(n => n.id === edge.target_id);

      if (sourceNode && targetNode && sourceNode.domain && targetNode.domain &&
          sourceNode.domain !== targetNode.domain) {
        const pairKey = [sourceNode.domain, targetNode.domain].sort().join('|');
        if (!domainPairs.has(pairKey)) {
          domainPairs.set(pairKey, { concepts: new Set(), doctrines: new Set(), edges: 0 });
        }
        const pair = domainPairs.get(pairKey)!;
        pair.concepts.add(sourceNode.label);
        pair.concepts.add(targetNode.label);
        for (const d of sourceNode.doctrine_ids) pair.doctrines.add(d);
        for (const d of targetNode.doctrine_ids) pair.doctrines.add(d);
        pair.edges++;
      }
    }

    for (const [pairKey, data] of domainPairs) {
      const [fromDomain, toDomain] = pairKey.split('|');
      crossDomainInsights.push({
        from_domain: fromDomain,
        to_domain: toDomain,
        bridging_concepts: Array.from(data.concepts).slice(0, 10),
        bridging_doctrines: Array.from(data.doctrines).slice(0, 10),
        relationship_type: 'cross_domain',
        strength: Math.min(data.edges * 0.2, 1.0),
      });
    }

    // Step 6: Find involved communities
    const involvedCommunities: Community[] = [];
    const nodeIdList = Array.from(matchedNodeIds).slice(0, 20);
    if (nodeIdList.length > 0) {
      for (const nodeId of nodeIdList.slice(0, 5)) {
        const commResult = await db.prepare(`
          SELECT * FROM communities WHERE INSTR(node_ids, ?) > 0 LIMIT 3
        `).bind(nodeId).all();

        for (const row of (commResult.results || [])) {
          const comm: Community = {
            id: row.id as number,
            name: row.name as string,
            node_ids: jsonParse<string[]>(row.node_ids as string, []),
            summary: row.summary as string,
            domains: jsonParse<string[]>(row.domains as string, []),
            size: (row.size as number) || 0,
            density: (row.density as number) || 0,
            created_at: row.created_at as string,
          };
          if (!involvedCommunities.find(c => c.id === comm.id)) {
            involvedCommunities.push(comm);
          }
        }
      }
    }

    // Count unique domains crossed
    const domainsCrossed = new Set<string>();
    for (const node of matchedNodes) {
      if (node.domain) domainsCrossed.add(node.domain);
    }

    const response: GraphQueryResponse & { partial?: boolean; time_ms?: number } = {
      query: body.query,
      matched_nodes: matchedNodes.slice(0, maxResults),
      traversed_edges: traversedEdges.slice(0, 100),
      connected_doctrines: connectedDoctrines,
      cross_domain_insights: crossDomainInsights,
      communities_involved: involvedCommunities.slice(0, 5),
      stats: {
        nodes_searched: nodesSearched,
        edges_traversed: edgesTraversed,
        domains_crossed: domainsCrossed.size,
        hops_used: hopsUsed,
      },
    };

    if (timedOut) {
      response.partial = true;
    }
    response.time_ms = Date.now() - queryStartTime;

    return c.json(response);
  } catch (err) {
    return c.json({ error: 'Query failed', details: String(err) }, 500);
  }
});

// ── POST /graph/traverse ──────────────────────────────────────────────────────

app.post('/graph/traverse', async (c) => {
  const db = c.env.DB;

  let body: TraverseRequest;
  try {
    body = await c.req.json<TraverseRequest>();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  if (!body.start_node) {
    return c.json({ error: 'start_node is required' }, 400);
  }

  const maxDepth = Math.min(body.max_depth || 2, MAX_HOPS);
  const direction = body.direction || 'both';
  const filterDomain = body.filter_domain || null;
  const filterRelationship = body.filter_relationship || null;

  try {
    // Get start node
    const startRow = await db.prepare('SELECT * FROM nodes WHERE id = ?')
      .bind(body.start_node).first();

    if (!startRow) {
      // Try searching by label using INSTR instead of LIKE
      const searchResult = await db.prepare(
        'SELECT * FROM nodes WHERE INSTR(LOWER(label), LOWER(?)) > 0 ORDER BY weight DESC LIMIT 1'
      ).bind(body.start_node).first();

      if (!searchResult) {
        return c.json({ error: 'Start node not found' }, 404);
      }
      // Override with found node
      body.start_node = searchResult.id as string;
    }

    const startNode = dbNodeToGraphNode(
      (startRow || await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(body.start_node).first()) as Record<string, unknown>
    );

    const visited: GraphNode[] = [startNode];
    const visitedIds = new Set<string>([startNode.id]);
    const collectedEdges: GraphEdge[] = [];
    const paths: string[][] = [[startNode.id]];
    let frontier = new Set<string>([startNode.id]);
    let depthReached = 0;
    let traverseTimedOut = false;
    const traverseStart = Date.now();

    for (let depth = 0; depth < maxDepth; depth++) {
      if (frontier.size === 0) break;
      if (Date.now() - traverseStart > TRAVERSE_TIME_BUDGET_MS) { traverseTimedOut = true; break; }

      const nextFrontier = new Set<string>();
      const newPaths: string[][] = [];

      // Cap frontier to 15 nodes per hop to prevent explosion on dense graph
      const frontierSlice = Array.from(frontier).slice(0, 15);

      for (const nodeId of frontierSlice) {
        if (Date.now() - traverseStart > TRAVERSE_TIME_BUDGET_MS) { traverseTimedOut = true; break; }

        let edgeQuery: string;
        const binds: (string | null)[] = [];

        if (direction === 'outbound') {
          edgeQuery = 'SELECT * FROM edges WHERE source_id = ?';
          binds.push(nodeId);
        } else if (direction === 'inbound') {
          edgeQuery = 'SELECT * FROM edges WHERE target_id = ?';
          binds.push(nodeId);
        } else {
          edgeQuery = 'SELECT * FROM edges WHERE source_id = ? OR target_id = ?';
          binds.push(nodeId, nodeId);
        }

        if (filterRelationship) {
          edgeQuery += ' AND relationship = ?';
          binds.push(filterRelationship);
        }

        // Reduced from 30 to 12 edges per node
        edgeQuery += ' ORDER BY weight DESC LIMIT 12';

        const edgeResult = await db.prepare(edgeQuery).bind(...binds).all();

        for (const row of (edgeResult.results || [])) {
          const edge = dbEdgeToGraphEdge(row as Record<string, unknown>);
          collectedEdges.push(edge);

          const neighborId = edge.source_id === nodeId ? edge.target_id : edge.source_id;
          if (!visitedIds.has(neighborId)) {
            visitedIds.add(neighborId);
            nextFrontier.add(neighborId);

            // Record path
            const parentPath = paths.find(p => p[p.length - 1] === nodeId) || [nodeId];
            newPaths.push([...parentPath, neighborId]);
          }
        }
      }

      if (traverseTimedOut) break;

      // Fetch newly discovered nodes (max 40)
      if (nextFrontier.size > 0) {
        const newIds = Array.from(nextFrontier).slice(0, 40);
        const placeholders = newIds.map(() => '?').join(',');
        let nodeQuery = `SELECT * FROM nodes WHERE id IN (${placeholders})`;
        const nodeBinds = [...newIds];

        if (filterDomain) {
          nodeQuery += ' AND domain = ?';
          nodeBinds.push(filterDomain);
        }

        const nodeResult = await db.prepare(nodeQuery).bind(...nodeBinds).all();
        const validIds = new Set<string>();

        for (const row of (nodeResult.results || [])) {
          const node = dbNodeToGraphNode(row as Record<string, unknown>);
          visited.push(node);
          validIds.add(node.id);
        }

        // If domain filtering, only keep valid nodes in frontier
        if (filterDomain) {
          for (const id of nextFrontier) {
            if (!validIds.has(id)) nextFrontier.delete(id);
          }
        }
      }

      paths.push(...newPaths);
      frontier = nextFrontier;
      depthReached = depth + 1;
    }

    const response: TraverseResponse & { partial?: boolean; time_ms?: number } = {
      start_node: startNode,
      visited: visited.slice(0, 200),
      edges: collectedEdges.slice(0, 500),
      depth_reached: depthReached,
      paths: paths.slice(0, 100),
    };

    if (traverseTimedOut) response.partial = true;
    response.time_ms = Date.now() - traverseStart;

    return c.json(response);
  } catch (err) {
    return c.json({ error: 'Traversal failed', details: String(err) }, 500);
  }
});

// ── POST /graph/community ─────────────────────────────────────────────────────

app.post('/graph/community', async (c) => {
  const db = c.env.DB;

  let body: { refresh?: boolean; min_size?: number } = {};
  try {
    body = await c.req.json();
  } catch { /* defaults */ }

  try {
    if (body.refresh) {
      const communitiesFound = await detectCommunities(db);
      return c.json({
        status: 'complete',
        communities_found: communitiesFound,
        message: `Detected ${communitiesFound} communities via label propagation`,
      });
    }

    // Return existing communities
    const minSize = body.min_size || 3;
    const result = await db.prepare(`
      SELECT * FROM communities WHERE size >= ? ORDER BY size DESC LIMIT 100
    `).bind(minSize).all();

    const communities = (result.results || []).map(row => ({
      id: row.id as number,
      name: row.name as string,
      node_ids: jsonParse<string[]>(row.node_ids as string, []),
      summary: row.summary as string,
      domains: jsonParse<string[]>(row.domains as string, []),
      size: (row.size as number) || 0,
      density: (row.density as number) || 0,
      created_at: row.created_at as string,
    }));

    return c.json({
      communities,
      total: communities.length,
      min_size_filter: minSize,
    });
  } catch (err) {
    return c.json({ error: 'Community detection failed', details: String(err) }, 500);
  }
});

// ── GET /graph/search — Search nodes by label ─────────────────────────────────

app.get('/graph/search', async (c) => {
  const db = c.env.DB;
  const q = c.req.query('q') || '';
  const type = c.req.query('type') || null;
  const domain = c.req.query('domain') || null;
  const limit = Math.min(parseInt(c.req.query('limit') || '20'), 100);

  if (!q) return c.json({ error: 'Query parameter q is required' }, 400);

  try {
    let query = 'SELECT * FROM nodes WHERE INSTR(LOWER(label), LOWER(?)) > 0';
    const binds: (string | number)[] = [q];

    if (type) {
      query += ' AND type = ?';
      binds.push(type);
    }
    if (domain) {
      query += ' AND domain = ?';
      binds.push(domain);
    }

    query += ' ORDER BY weight DESC LIMIT ?';
    binds.push(limit);

    const result = await db.prepare(query).bind(...binds).all();
    const nodes = (result.results || []).map(r => dbNodeToGraphNode(r as Record<string, unknown>));

    return c.json({ nodes, total: nodes.length, query: q });
  } catch (err) {
    return c.json({ error: 'Search failed', details: String(err) }, 500);
  }
});

// ── GET /graph/build-history — Build log ──────────────────────────────────────

app.get('/graph/build-history', async (c) => {
  const db = c.env.DB;
  const limit = Math.min(parseInt(c.req.query('limit') || '20'), 100);

  try {
    const result = await db.prepare(
      'SELECT * FROM build_log ORDER BY id DESC LIMIT ?'
    ).bind(limit).all();

    return c.json({ builds: result.results || [], total: (result.results || []).length });
  } catch (err) {
    return c.json({ error: 'Failed to fetch build history', details: String(err) }, 500);
  }
});

// ── POST /graph/explain — Explain the connection between two concepts ─────────

app.post('/graph/explain', async (c) => {
  const db = c.env.DB;

  let body: { concept_a: string; concept_b: string; max_hops?: number };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  if (!body.concept_a || !body.concept_b) {
    return c.json({ error: 'concept_a and concept_b are required' }, 400);
  }

  const maxHops = Math.min(body.max_hops || 3, MAX_HOPS);

  try {
    // Find node A
    const nodeA = await db.prepare(
      'SELECT * FROM nodes WHERE INSTR(LOWER(label), LOWER(?)) > 0 ORDER BY weight DESC LIMIT 1'
    ).bind(body.concept_a).first();

    // Find node B
    const nodeB = await db.prepare(
      'SELECT * FROM nodes WHERE INSTR(LOWER(label), LOWER(?)) > 0 ORDER BY weight DESC LIMIT 1'
    ).bind(body.concept_b).first();

    if (!nodeA || !nodeB) {
      return c.json({
        error: 'One or both concepts not found in the graph',
        found_a: !!nodeA,
        found_b: !!nodeB,
      }, 404);
    }

    const startId = nodeA.id as string;
    const targetId = nodeB.id as string;

    // BFS from A to B (with time budget and queue size limit for large graphs)
    const queue: Array<{ nodeId: string; path: string[]; edges: GraphEdge[] }> = [
      { nodeId: startId, path: [startId], edges: [] }
    ];
    const visited = new Set<string>([startId]);
    let foundPath: { path: string[]; edges: GraphEdge[] } | null = null;
    const explainStart = Date.now();
    const MAX_QUEUE_SIZE = 200; // Prevent unbounded BFS on dense graph

    while (queue.length > 0 && !foundPath) {
      if (Date.now() - explainStart > EXPLAIN_TIME_BUDGET_MS) break;
      if (queue.length > MAX_QUEUE_SIZE) {
        // Trim queue to keep only shortest paths (BFS guarantees order)
        queue.splice(MAX_QUEUE_SIZE);
      }

      const current = queue.shift()!;
      if (current.path.length > maxHops + 1) break;

      // Reduced from 30 to 15 edges per node for explain
      const edgeResult = await db.prepare(`
        SELECT * FROM edges WHERE source_id = ? OR target_id = ?
        ORDER BY weight DESC LIMIT 15
      `).bind(current.nodeId, current.nodeId).all();

      for (const row of (edgeResult.results || [])) {
        const edge = dbEdgeToGraphEdge(row as Record<string, unknown>);
        const neighborId = edge.source_id === current.nodeId ? edge.target_id : edge.source_id;

        if (neighborId === targetId) {
          foundPath = {
            path: [...current.path, neighborId],
            edges: [...current.edges, edge],
          };
          break;
        }

        if (!visited.has(neighborId) && current.path.length < maxHops + 1) {
          visited.add(neighborId);
          queue.push({
            nodeId: neighborId,
            path: [...current.path, neighborId],
            edges: [...current.edges, edge],
          });
        }
      }
    }

    if (!foundPath) {
      return c.json({
        connected: false,
        concept_a: { id: nodeA.id, label: nodeA.label, domain: nodeA.domain },
        concept_b: { id: nodeB.id, label: nodeB.label, domain: nodeB.domain },
        message: `No path found within ${maxHops} hops`,
      });
    }

    // Resolve path nodes
    const pathNodes: GraphNode[] = [];
    for (const nodeId of foundPath.path) {
      const row = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(nodeId).first();
      if (row) pathNodes.push(dbNodeToGraphNode(row as Record<string, unknown>));
    }

    // Collect all doctrine IDs along the path
    const pathDoctrineIds = new Set<string>();
    for (const node of pathNodes) {
      for (const dId of node.doctrine_ids) pathDoctrineIds.add(dId);
    }

    return c.json({
      connected: true,
      concept_a: { id: nodeA.id, label: nodeA.label, domain: nodeA.domain },
      concept_b: { id: nodeB.id, label: nodeB.label, domain: nodeB.domain },
      path_length: foundPath.path.length - 1,
      path_nodes: pathNodes,
      path_edges: foundPath.edges,
      doctrines_along_path: Array.from(pathDoctrineIds).slice(0, 20),
      explanation: pathNodes.map(n => `[${n.domain}] ${n.label}`).join(' -> '),
    });
  } catch (err) {
    return c.json({ error: 'Explanation failed', details: String(err) }, 500);
  }
});

// ── POST /graph/subgraph — Extract a subgraph around a topic ──────────────────

app.post('/graph/subgraph', async (c) => {
  const db = c.env.DB;

  let body: { topic: string; radius?: number; max_nodes?: number };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  if (!body.topic) return c.json({ error: 'topic is required' }, 400);

  const radius = Math.min(body.radius || 2, 4);
  const maxNodes = Math.min(body.max_nodes || 100, 500);

  try {
    // Find seed nodes matching the topic
    const seedResult = await db.prepare(
      'SELECT * FROM nodes WHERE INSTR(LOWER(label), LOWER(?)) > 0 ORDER BY weight DESC LIMIT 5'
    ).bind(body.topic).all();

    if (!seedResult.results || seedResult.results.length === 0) {
      return c.json({ error: 'No matching nodes found for topic', topic: body.topic }, 404);
    }

    const subgraphNodes = new Map<string, GraphNode>();
    const subgraphEdges: GraphEdge[] = [];
    let frontier = new Set<string>();

    for (const row of seedResult.results) {
      const node = dbNodeToGraphNode(row as Record<string, unknown>);
      subgraphNodes.set(node.id, node);
      frontier.add(node.id);
    }

    // Expand outward (with time budget)
    const subgraphStart = Date.now();
    let subgraphTimedOut = false;

    for (let r = 0; r < radius; r++) {
      if (frontier.size === 0 || subgraphNodes.size >= maxNodes) break;
      if (Date.now() - subgraphStart > QUERY_TIME_BUDGET_MS) { subgraphTimedOut = true; break; }

      const nextFrontier = new Set<string>();

      // Cap frontier to 20 nodes per radius step
      const frontierSlice = Array.from(frontier).slice(0, 20);

      for (const nodeId of frontierSlice) {
        if (subgraphNodes.size >= maxNodes) break;
        if (Date.now() - subgraphStart > QUERY_TIME_BUDGET_MS) { subgraphTimedOut = true; break; }

        // Reduced from 15 to 10 edges per node
        const edgeResult = await db.prepare(`
          SELECT * FROM edges WHERE source_id = ? OR target_id = ?
          ORDER BY weight DESC LIMIT 10
        `).bind(nodeId, nodeId).all();

        for (const row of (edgeResult.results || [])) {
          const edge = dbEdgeToGraphEdge(row as Record<string, unknown>);
          subgraphEdges.push(edge);

          const neighborId = edge.source_id === nodeId ? edge.target_id : edge.source_id;
          if (!subgraphNodes.has(neighborId) && subgraphNodes.size < maxNodes) {
            nextFrontier.add(neighborId);
          }
        }
      }

      if (subgraphTimedOut) break;

      // Fetch new nodes
      if (nextFrontier.size > 0) {
        const newIds = Array.from(nextFrontier).slice(0, maxNodes - subgraphNodes.size);
        if (newIds.length > 0) {
          const placeholders = newIds.map(() => '?').join(',');
          const nodeResult = await db.prepare(
            `SELECT * FROM nodes WHERE id IN (${placeholders})`
          ).bind(...newIds).all();

          for (const row of (nodeResult.results || [])) {
            const node = dbNodeToGraphNode(row as Record<string, unknown>);
            subgraphNodes.set(node.id, node);
          }
        }
      }

      frontier = nextFrontier;
    }

    // Get unique domains
    const domains = new Set<string>();
    for (const node of subgraphNodes.values()) {
      if (node.domain) domains.add(node.domain);
    }

    // Deduplicate edges
    const edgeSet = new Set<string>();
    const uniqueEdges: GraphEdge[] = [];
    for (const edge of subgraphEdges) {
      const key = `${edge.source_id}|${edge.target_id}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        // Only include edges where both endpoints are in our subgraph
        if (subgraphNodes.has(edge.source_id) && subgraphNodes.has(edge.target_id)) {
          uniqueEdges.push(edge);
        }
      }
    }

    return c.json({
      topic: body.topic,
      nodes: Array.from(subgraphNodes.values()),
      edges: uniqueEdges,
      domains: Array.from(domains),
      partial: subgraphTimedOut,
      time_ms: Date.now() - subgraphStart,
      stats: {
        node_count: subgraphNodes.size,
        edge_count: uniqueEdges.length,
        domain_count: domains.size,
        radius_used: radius,
      },
    });
  } catch (err) {
    return c.json({ error: 'Subgraph extraction failed', details: String(err) }, 500);
  }
});

// ── Fallback ──────────────────────────────────────────────────────────────────

app.get('/', (c) => {
  return c.json({
    service: 'echo-graph-rag',
    version: '1.0.0',
    description: 'GraphRAG Knowledge Graph + RAG across 674 ECHO engines and 30,626 doctrines',
    endpoints: {
      'GET /health': 'Health check',
      'GET /graph/stats': 'Graph statistics',
      'GET /graph/domains': 'List all domains with node/edge counts',
      'GET /graph/node/:id': 'Get a specific node and its edges',
      'GET /graph/connections/:domain1/:domain2': 'Find connections between two domains',
      'GET /graph/search?q=&type=&domain=&limit=': 'Search nodes by label',
      'GET /graph/build-history': 'Build log history',
      'POST /graph/build': 'Build/rebuild the knowledge graph from engine doctrines',
      'POST /graph/query': 'GraphRAG query with cross-domain traversal',
      'POST /graph/traverse': 'Manual graph traversal from a start node',
      'POST /graph/community': 'Community detection (label propagation)',
      'POST /graph/explain': 'Explain connection between two concepts',
      'POST /graph/subgraph': 'Extract a subgraph around a topic',
    },
  });
});

app.notFound((c) => {
  return c.json({ error: 'Not found', path: c.req.path }, 404);
});

app.onError((err, c) => {
  console.error('Unhandled error:', err);
  return c.json({ error: 'Internal server error', message: err.message }, 500);
});

export default app;
