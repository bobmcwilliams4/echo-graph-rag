// Echo Graph RAG - Type Definitions
// Knowledge Graph + RAG across 674 engines, 30,626 doctrines

export interface Env {
  DB: D1Database;
  DOCTRINES_DB: D1Database;
  CACHE: KVNamespace;
  ENGINE_RUNTIME: Fetcher;
  SHARED_BRAIN: Fetcher;
  ENVIRONMENT: string;
  ENGINE_RUNTIME_URL: string;
}

// ── Graph Primitives ──────────────────────────────────────────────────────────

export interface GraphNode {
  id: string;
  label: string;
  type: NodeType;
  domain: string | null;
  properties: Record<string, unknown>;
  doctrine_ids: string[];
  weight: number;
  created_at: string;
  updated_at: string;
}

export type NodeType = 'concept' | 'authority' | 'legal_code' | 'entity' | 'domain' | 'keyword' | 'precedent';

export interface GraphEdge {
  id: number;
  source_id: string;
  target_id: string;
  relationship: EdgeRelationship;
  weight: number;
  properties: Record<string, unknown>;
  created_at: string;
}

export type EdgeRelationship = 'related_to' | 'cites' | 'contradicts' | 'specializes' | 'generalizes' | 'co_occurs' | 'bridges';

export interface Community {
  id: number;
  name: string;
  node_ids: string[];
  summary: string;
  domains: string[];
  size: number;
  density: number;
  created_at: string;
}

// ── API Request/Response Types ────────────────────────────────────────────────

export interface GraphBuildRequest {
  force_rebuild?: boolean;
  domains?: string[];
  batch_size?: number;
  max_doctrines?: number;
  start_offset?: number;
}

export interface GraphBuildResponse {
  status: string;
  build_id: number;
  nodes_created: number;
  edges_created: number;
  communities_found: number;
  doctrines_processed: number;
  domains_connected: string[];
  duration_ms: number;
}

export interface GraphQueryRequest {
  query: string;
  max_hops?: number;
  max_results?: number;
  domains?: string[];
  include_doctrines?: boolean;
}

export interface GraphQueryResponse {
  query: string;
  matched_nodes: GraphNode[];
  traversed_edges: GraphEdge[];
  connected_doctrines: DoctrineResult[];
  cross_domain_insights: CrossDomainInsight[];
  communities_involved: Community[];
  stats: {
    nodes_searched: number;
    edges_traversed: number;
    domains_crossed: number;
    hops_used: number;
  };
}

export interface DoctrineResult {
  doctrine_id: string;
  engine_id: string;
  domain: string;
  topic: string;
  content: string;
  relevance_score: number;
  connection_path: string[];
}

export interface CrossDomainInsight {
  from_domain: string;
  to_domain: string;
  bridging_concepts: string[];
  bridging_doctrines: string[];
  relationship_type: string;
  strength: number;
}

export interface TraverseRequest {
  start_node: string;
  direction: 'outbound' | 'inbound' | 'both';
  max_depth: number;
  filter_domain?: string;
  filter_relationship?: EdgeRelationship;
}

export interface TraverseResponse {
  start_node: GraphNode;
  visited: GraphNode[];
  edges: GraphEdge[];
  depth_reached: number;
  paths: string[][];
}

export interface GraphStats {
  total_nodes: number;
  total_edges: number;
  total_communities: number;
  node_type_distribution: Record<string, number>;
  edge_relationship_distribution: Record<string, number>;
  domain_distribution: Record<string, { nodes: number; edges: number }>;
  most_connected_nodes: Array<{ id: string; label: string; connections: number }>;
  cross_domain_edge_count: number;
  avg_degree: number;
  density: number;
  last_build: string | null;
}

export interface DomainInfo {
  domain: string;
  node_count: number;
  edge_count: number;
  top_concepts: string[];
  connected_domains: string[];
}

export interface ConnectionPath {
  from_domain: string;
  to_domain: string;
  shortest_path: GraphNode[];
  bridging_edges: GraphEdge[];
  bridging_doctrines: DoctrineResult[];
  total_paths: number;
}

// ── Engine Runtime Types ──────────────────────────────────────────────────────

export interface EngineDoctrine {
  id: string;
  engine_id: string;
  domain: string;
  topic: string;
  keywords: string[];
  conclusion_template: string;
  reasoning_framework: string;
  key_factors: string[];
  primary_authority: string[];
  controlling_precedent: string;
  confidence: string;
  entity_scope: string;
  burden_holder: string;
  adversary_position: string;
  counter_arguments: string[];
  resolution_strategy: string;
}

export interface EngineRuntimeDoctrinesResponse {
  doctrines: EngineDoctrine[];
  total: number;
  offset: number;
  limit: number;
}

// ── Internal Processing Types ─────────────────────────────────────────────────

export interface ExtractedEntity {
  id: string;
  label: string;
  type: NodeType;
  domain: string;
  source_doctrine_id: string;
  context: string;
}

export interface ExtractedEdge {
  source_id: string;
  target_id: string;
  relationship: EdgeRelationship;
  weight: number;
  doctrine_id: string;
}

export interface BuildProgress {
  phase: string;
  current: number;
  total: number;
  elapsed_ms: number;
}
