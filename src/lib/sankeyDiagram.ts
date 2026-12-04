import { EPS } from './constants.js';
import type { RawSankeyLink, RawSankeyNode, SankeyLink, SankeyNode } from './types.js';

// Layered Sankey layout.
//
// The layout follows the classic layered ("Sugiyama") approach:
//   1. Links that would close a cycle are marked as back links (the smallest flows of a cycle).
//   2. Every node is assigned to a column (longest path from the sources). Nodes with
//      `stackBelow` share the column of the node they are stacked below. They are drawn reversed
//      (inflows on the right, outflows on the left), so that the flows between them and the node
//      they are stacked below form a local loop. Nodes with `attachTo` (e.g. storage inflow and
//      spillage) are placed directly beside the stacked node they are attached to.
//   3. Every link that skips columns gets an invisible, straight "band" spanning all columns it
//      passes. Back links get a band below the nodes they connect, running from right to left.
//      Bands reserve vertical space, so nodes are never drawn on top of a passing flow, and links
//      only curve when they leave their source and when they enter their target.
//   4. The order within each column is chosen to reduce crossings (barycenter heuristic).
//   5. Vertical positions are relaxed iteratively so that links run as straight as possible.
//
// Originally based on https://gist.github.com/cfergus/3956043 and
// https://gist.github.com/soxofaan/bb6f91d57dc4b6afe91d

/** default width of a node */
export const NODE_WIDTH = 140;
/** minimum vertical padding between nodes (leaves room for the label of small nodes) */
export const NODE_PADDING = 28;
/** vertical padding between a node and a node stacked below it */
export const STACK_PADDING = 18;
/** vertical padding between two bands of links passing through a column */
export const BAND_PADDING = 3;
/** vertical padding between a node and a band directly below it */
export const BAND_NODE_PADDING = 8;
/** max height of a node */
export const NODE_MAX_HEIGHT = 200;
/** horizontal distance between columns */
export const NODE_DISTANCE_BETWEEN = 180;
/** height of the diagram relative to the height of the tightest packing of its nodes */
export const HEIGHT_SLACK = 1.3;
/** number of layout iterations to compute node's vertical position */
export const NUM_DEPTH_LAYOUT_ITERATIONS = 48;
/** number of sweeps of the crossing reduction */
export const NUM_ORDERING_SWEEPS = 12;
/** maximum horizontal extent of a turn (back links and links between stacked nodes) */
export const MAX_TURN_EXTENT = NODE_DISTANCE_BETWEEN * 0.35;
/** maximum width of a node attached beside another node (e.g. the inflow of a storage) */
export const ATTACHED_NODE_WIDTH = 40;
/** horizontal gap between an attached node and the node it is attached to */
export const ATTACHED_NODE_GAP = 10;
/** maximum length of the arrowheads on links that run backwards */
export const ARROW_SIZE = 9;
/** Node's max height used for structure-only mode */
export const NODE_MAX_HEIGHT_STRUCTURE_ONLY = 40;
/** Link height used for structure-only mode */
export const LINK_HEIGHT_STRUCTURE_ONLY = 6;

/** An item of the layered graph: a real node or a band of a link spanning several columns. */
interface Item {
	/** The real node, or null if this is a band */
	node: SankeyNode | null;
	/** The link a band belongs to */
	link: SankeyLink | null;
	/** First column of the item */
	col0: number;
	/** Last column of the item (equal to col0 for nodes) */
	col1: number;
	y: number;
	dy: number;
	/** Position within each of its columns during crossing reduction, indexed by col - col0 */
	orders: number[];
	/** Pieces attached to the left edge, top to bottom */
	left: Piece[];
	/** Pieces attached to the right edge, top to bottom */
	right: Piece[];
	/** For stacked nodes and their bands: the node they are stacked below */
	host: Item | null;
	/** Nodes stacked below this node */
	stacked: Item[];
	/** For bands of back links: the source and target of the link */
	loopEnds: [Item, Item] | null;
	/** For attached nodes: the item they are attached to, and on which side */
	attached: { anchor: Item; side: 'left' | 'right' } | null;
}

/**
 * A piece of a link between two items.
 * - span: from the right edge of `a` to the left edge of `b` (in the next column)
 * - turnRight: U-turn from the right edge of `a` to the right edge of `b`
 * - turnLeft: U-turn from the left edge of `a` to the left edge of `b`
 * - side: straight leftwards from the left edge of `a` to the right edge of `b`, between a node
 *   and a node attached beside it
 * The flow always runs from `a` to `b`.
 */
interface Piece {
	kind: 'span' | 'turnRight' | 'turnLeft' | 'side';
	link: SankeyLink;
	a: Item;
	b: Item;
	/** Offset of the piece's top edge within the stack of pieces at `a` */
	ay: number;
	/** Offset of the piece's top edge within the stack of pieces at `b` */
	by: number;
	dy: number;
	weight: number;
}

/** The pieces of a link, in the order of the flow. */
interface Route {
	pieces: Piece[];
}

export interface SankeyBounds {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

let nodes: SankeyNode[] = [];
let links: SankeyLink[] = [];
let showStructureOnly: boolean = false;

/** The node each stacked node is stacked below */
let hostOf = new Map<SankeyNode, SankeyNode>();
/** The node each attached node is attached to, and on which side */
let attachedTo = new Map<SankeyNode, { anchor: SankeyNode; side: 'left' | 'right' }>();
let items: Item[] = [];
let itemOf = new Map<SankeyNode, Item>();
let columns: Item[][] = [];
let columnX: number[] = [];
let columnWidth: number[] = [];
/** Height the vertical layout tries to keep the diagram within */
let diagramHeight = Infinity;
let routes = new Map<SankeyLink, Route>();
let paths = new Map<SankeyLink, string>();
let arrows = new Map<SankeyLink, string>();
let bounds: SankeyBounds = { x0: 0, y0: 0, x1: 0, y1: 0 };

// ==========================
// Section: Utility functions
// ==========================

/**
 * Compute the sum of values in an array using a mapping function.
 * @param array The array to iterate over.
 * @param f The mapping function to apply to each element.
 * @returns The computed sum.
 */
function sum<T>(array: T[], f: (el: T) => number) {
	return array.reduce((sum, el) => sum + f(el), 0);
}

function center(item: Item) {
	return item.y + item.dy / 2;
}

/** The item at the other end of a piece. */
function other(piece: Piece, item: Item) {
	return piece.a === item ? piece.b : piece.a;
}

/** Offset of a piece within the stack of the given item. */
function offsetAt(piece: Piece, item: Item) {
	return piece.a === item ? piece.ay : piece.by;
}

function setOffsetAt(piece: Piece, item: Item, offset: number) {
	if (piece.a === item) piece.ay = offset;
	else piece.by = offset;
}

/** The columns an item occupies. */
function columnRange(item: Item) {
	return Array.from({ length: item.col1 - item.col0 + 1 }, (_, i) => item.col0 + i);
}

function nodeWidth(node: SankeyNode) {
	return NODE_WIDTH * node.widthFactor;
}

/**
 * Width of an item that is a node. Attached nodes fit into the free space beside the node they
 * are attached to, within its column.
 */
function itemWidth(item: Item) {
	if (!item.attached) return nodeWidth(item.node!);
	const anchor = item.attached.anchor;
	const margin = (columnWidth[anchor.col0] - nodeWidth(anchor.node!)) / 2;
	return Math.max(NODE_WIDTH * 0.1, Math.min(ATTACHED_NODE_WIDTH, margin - 2 * ATTACHED_NODE_GAP));
}

/** x coordinate of the left edge of an item. Narrow nodes are centered within their column. */
function leftX(item: Item): number {
	if (!item.node) return columnX[item.col0];
	if (item.attached) {
		const { anchor, side } = item.attached;
		return side === 'right'
			? rightX(anchor) + ATTACHED_NODE_GAP
			: leftX(anchor) - ATTACHED_NODE_GAP - itemWidth(item);
	}
	return columnX[item.col0] + (columnWidth[item.col0] - nodeWidth(item.node)) / 2;
}

/** x coordinate of the right edge of an item. */
function rightX(item: Item): number {
	if (!item.node) return columnX[item.col1] + columnWidth[item.col1];
	return leftX(item) + itemWidth(item);
}

/**
 * The node a node is represented by during column assignment: the node it is stacked below,
 * directly or via the node it is attached to.
 */
function representative(node: SankeyNode) {
	const anchor = attachedTo.get(node)?.anchor ?? node;
	return hostOf.get(anchor) ?? anchor;
}

/** Whether the link connects a stacked node with the node it is stacked below. */
function isStackLink(link: SankeyLink) {
	return link.source !== link.target && representative(link.source) === representative(link.target);
}

// ====================================
// Section: Abstract graph computations
// ====================================

/**
 * For each node, compute the incoming and outgoing links.
 */
function computeNodeLinks() {
	nodes.forEach((node) => {
		node.linksOut = links.filter((link) => link.source === node);
		node.linksIn = links.filter((link) => link.target === node);
	});
}

/**
 * Compute the value of each node as the maximum of incoming and outgoing link values.
 * Ideally, the incoming and outgoing link values should be equal,
 */
function computeNodeValues() {
	nodes.forEach((node) => {
		node.value = showStructureOnly
			? 1
			: Math.max(
					sum(node.linksIn, (link) => link.value),
					sum(node.linksOut, (link) => link.value)
				);
	});
}

/**
 * Remove nodes that have no incoming or outgoing links.
 */
function filterEmptyNodes() {
	nodes = nodes.filter((node) => node.linksIn.length > 0 || node.linksOut.length > 0);
}

/**
 * Resolve the `stackBelow` references of the nodes. References to nodes that are not shown,
 * or that are stacked themselves, are ignored.
 */
function resolveStacks() {
	hostOf = new Map();
	const byRef = new Map(nodes.map((node) => [`${node.id}\u0000${node.label}`, node]));
	nodes.forEach((node) => {
		if (!node.stackBelow) return;
		const host = byRef.get(`${node.stackBelow.id}\u0000${node.stackBelow.label}`);
		if (host && host !== node && !host.stackBelow) hostOf.set(node, host);
	});

	// Attached nodes: only beside a stacked node, as there is free space beside it in its column.
	// Stacked nodes are drawn reversed, so a node on the right may only flow into it and a node on
	// the left may only receive flows from it.
	attachedTo = new Map();
	nodes.forEach((node) => {
		if (!node.attachTo || hostOf.has(node)) return;
		const anchor = byRef.get(`${node.attachTo.id}\u0000${node.attachTo.label}`);
		if (!anchor || !hostOf.has(anchor)) return;
		const side = node.attachTo.side;
		const valid =
			side === 'right'
				? node.linksIn.length === 0 && node.linksOut.every((link) => link.target === anchor)
				: node.linksOut.length === 0 && node.linksIn.every((link) => link.source === anchor);
		if (valid) attachedTo.set(node, { anchor, side });
	});
}

/**
 * Mark the links that would close a cycle.
 *
 * Links are added to an acyclic graph in order of decreasing value. A link that would close a
 * cycle is marked as a back link instead. Hence, the smallest flows of a cycle become back links.
 * Links between stacked nodes are never back links, they are drawn as turns.
 */
function markCycles() {
	const successors = new Map<SankeyNode, SankeyNode[]>();
	const order = links.map((_, i) => i).sort((i, j) => links[j].value - links[i].value || i - j);

	order.forEach((i) => {
		const link = links[i];
		link.causesCycle = false;
		if (isStackLink(link)) return;
		const source = representative(link.source);
		const target = representative(link.target);
		if (reaches(target, source, successors)) {
			link.causesCycle = true;
		} else {
			if (!successors.has(source)) successors.set(source, []);
			successors.get(source)!.push(target);
		}
	});
}

/**
 * Check whether `to` can be reached from `from` in the graph given by `successors`.
 */
function reaches(
	from: SankeyNode,
	to: SankeyNode,
	successors: Map<SankeyNode, SankeyNode[]>
): boolean {
	if (from === to) return true;
	const seen = new Set<SankeyNode>([from]);
	const stack = [from];
	while (stack.length) {
		const node = stack.pop()!;
		for (const next of successors.get(node) ?? []) {
			if (next === to) return true;
			if (!seen.has(next)) {
				seen.add(next);
				stack.push(next);
			}
		}
	}
	return false;
}

// ==================================
// Section: Column (breadth) layout
// ==================================

/**
 * Compute the column of each node.
 * Nodes are assigned to the column given by their longest distance from a source node. Then,
 * nodes are moved as far right as possible (directly before their leftmost successor), and nodes
 * with {stickTo: 'right'} are moved to the rightmost column. Stacked nodes are represented by the
 * node they are stacked below and share its column.
 */
function computeNodeColumns(): Map<SankeyNode, number> {
	const representatives = nodes.filter((node) => representative(node) === node);
	const successors = new Map<SankeyNode, SankeyNode[]>(representatives.map((n) => [n, []]));
	const predecessors = new Map<SankeyNode, SankeyNode[]>(representatives.map((n) => [n, []]));
	links.forEach((link) => {
		if (link.causesCycle || isStackLink(link)) return;
		const source = representative(link.source);
		const target = representative(link.target);
		if (source === target) return;
		successors.get(source)!.push(target);
		predecessors.get(target)!.push(source);
	});

	// Topological order of the acyclic graph (Kahn's algorithm)
	const inDegree = new Map(representatives.map((node) => [node, predecessors.get(node)!.length]));
	const queue = representatives.filter((node) => inDegree.get(node) === 0);
	const topological: SankeyNode[] = [];
	while (queue.length) {
		const node = queue.shift()!;
		topological.push(node);
		successors.get(node)!.forEach((next) => {
			const degree = inDegree.get(next)! - 1;
			inDegree.set(next, degree);
			if (degree === 0) queue.push(next);
		});
	}

	// Longest path from the sources
	const col = new Map<SankeyNode, number>(representatives.map((node) => [node, 0]));
	topological.forEach((node) => {
		successors.get(node)!.forEach((next) => {
			col.set(next, Math.max(col.get(next)!, col.get(node)! + 1));
		});
	});
	const maxCol = Math.max(0, ...col.values());

	// Move nodes right, directly before their leftmost successor.
	// Nodes that are only fed by {stickTo: 'left'} nodes (e.g. carriers that are only imported)
	// stay next to them, so that primary carriers form a column on the left.
	const isFedOnlyByLeftNodes = (node: SankeyNode) => {
		const sources = predecessors.get(node)!;
		return sources.length > 0 && sources.every((source) => source.stickTo === 'left');
	};
	topological
		.slice()
		.reverse()
		.forEach((node) => {
			if (node.stickTo !== null || isFedOnlyByLeftNodes(node)) return;
			const targetCols = successors.get(node)!.map((next) => col.get(next)!);
			if (targetCols.length === 0) return;
			col.set(node, Math.max(col.get(node)!, Math.min(...targetCols) - 1));
		});

	// Move all {stickTo: 'right'} nodes to the rightmost column
	representatives.forEach((node) => {
		if (node.stickTo === 'right') col.set(node, maxCol);
	});

	// Stacked and attached nodes share the column of their host
	nodes.forEach((node) => col.set(node, col.get(representative(node))!));

	return col;
}

// ========================================
// Section: Layered graph with link bands
// ========================================

/**
 * Compute the height of nodes and links.
 */
function computeHeights() {
	const maxHeight = showStructureOnly ? NODE_MAX_HEIGHT_STRUCTURE_ONLY : NODE_MAX_HEIGHT;
	const ky = Math.min(
		...nodes.map((node) => (node.value > EPS ? maxHeight / node.value : Infinity))
	);
	const scale = isFinite(ky) ? ky : 1;
	nodes.forEach((node) => {
		node.dy = node.value * scale;
	});
	links.forEach((link) => {
		link.dy = showStructureOnly ? LINK_HEIGHT_STRUCTURE_ONLY : link.value * scale;
	});
}

function newItem(
	col0: number,
	col1: number,
	dy: number,
	node: SankeyNode | null,
	link: SankeyLink | null
): Item {
	const item: Item = {
		node,
		link,
		col0,
		col1,
		y: 0,
		dy,
		orders: new Array(col1 - col0 + 1).fill(0),
		left: [],
		right: [],
		host: null,
		stacked: [],
		loopEnds: null,
		attached: null
	};
	items.push(item);
	return item;
}

/** Items of attached nodes. They are not part of the columns, but placed beside their anchor. */
let attachedItems: Item[] = [];

/**
 * Build the layered graph: one item per node, plus one band for each link that skips columns
 * and for each back link.
 */
function buildLayeredGraph(col: Map<SankeyNode, number>) {
	items = [];
	itemOf = new Map();
	routes = new Map();

	nodes.forEach((node) => {
		const c = col.get(node)!;
		itemOf.set(node, newItem(c, c, node.dy, node, null));
	});
	hostOf.forEach((host, node) => {
		const item = itemOf.get(node)!;
		item.host = itemOf.get(host)!;
		item.host.stacked.push(item);
	});
	attachedItems = [...attachedTo].map(([node, { anchor, side }]) => {
		const item = itemOf.get(node)!;
		item.attached = { anchor: itemOf.get(anchor)!, side };
		return item;
	});
	items = items.filter((item) => !item.attached);

	// Stacked nodes (e.g. storages) are drawn reversed, as a loop below their host: flows enter
	// them on the right and leave them on the left. Their links to other nodes (e.g. storage
	// inflow and spillage) run in bands directly below them: one for the flows in, one for the
	// flows out.
	const bandsIn = new Map<Item, Item[]>();
	const bandsOut = new Map<Item, Item[]>();
	const addStackBand = (link: SankeyLink, stackedItem: Item, where: Map<Item, Item[]>) => {
		const band = newItem(stackedItem.col0, stackedItem.col0, link.dy, null, link);
		band.host = stackedItem.host;
		if (!where.has(stackedItem)) where.set(stackedItem, []);
		where.get(stackedItem)!.push(band);
		return band;
	};

	links.forEach((link) => {
		const s = itemOf.get(link.source)!;
		const t = itemOf.get(link.target)!;
		const route: Route = { pieces: [] };
		const weight = showStructureOnly ? 1 : Math.max(link.value, EPS);
		const addPiece = (kind: Piece['kind'], a: Item, b: Item) => {
			const piece: Piece = { kind, link, a, b, ay: 0, by: 0, dy: link.dy, weight };
			if (kind === 'span') {
				a.right.push(piece);
				b.left.push(piece);
			} else if (kind === 'turnRight') {
				a.right.push(piece);
				b.right.push(piece);
			} else if (kind === 'turnLeft') {
				a.left.push(piece);
				b.left.push(piece);
			} else {
				a.left.push(piece);
				b.right.push(piece);
			}
			route.pieces.push(piece);
		};
		routes.set(link, route);

		if (s.attached || t.attached) {
			// Between an attached node and its anchor, which is drawn reversed like all stacked
			// nodes: a node attached on the right flows into the anchor, the anchor flows into a
			// node attached on the left
			addPiece('side', s, t);
			return;
		}
		if (isStackLink(link)) {
			// Between a stacked node and its host (or another node of the same stack): from the
			// host's output (right) to the stacked node's input (right), and from the stacked
			// node's output (left) to the host's input (left)
			addPiece(t.host === s || !s.host ? 'turnRight' : 'turnLeft', s, t);
			return;
		}

		// Leave a stacked source on its left, turning into its band of outgoing flows, and enter a
		// stacked target on its right, turning from its band of incoming flows
		let start = s;
		if (s.host) {
			start = addStackBand(link, s, bandsOut);
			addPiece('turnLeft', s, start);
		}
		const end = t.host ? addStackBand(link, t, bandsIn) : t;

		if (!link.causesCycle && t.col0 > s.col0) {
			// Forward link: a straight band through all columns between source and target
			if (end.col0 - start.col1 > 1) {
				const band = newItem(start.col1 + 1, end.col0 - 1, link.dy, null, link);
				addPiece('span', start, band);
				addPiece('span', band, end);
			} else {
				addPiece('span', start, end);
			}
		} else {
			// Back link: turn around right of the source, run leftwards below the nodes, and turn
			// around again left of the target
			const col0 = Math.min(s.col0, t.col0);
			const col1 = Math.max(s.col0, t.col0);
			const band = newItem(col0, col1, link.dy, null, link);
			band.loopEnds = [s.host ?? s, t.host ?? t];
			addPiece('turnRight', start, band);
			addPiece('turnLeft', band, end);
		}

		if (end !== t) addPiece('turnRight', end, t);
	});

	// Stack order below each host: stacked nodes with fewer links to other nodes first, as their
	// loops are nested in the loops of the ones below. Each stacked node is followed by its bands.
	items.forEach((item) => {
		if (!item.stacked.length) return;
		const numBands = (stacked: Item) =>
			(bandsIn.get(stacked)?.length ?? 0) + (bandsOut.get(stacked)?.length ?? 0);
		item.stacked = item.stacked
			.map((stacked, i) => ({ stacked, i }))
			.sort((a, b) => numBands(a.stacked) - numBands(b.stacked) || a.i - b.i)
			.flatMap(({ stacked }) => [
				stacked,
				...(bandsIn.get(stacked) ?? []),
				...(bandsOut.get(stacked) ?? [])
			]);
	});

	const numColumns = Math.max(0, ...items.map((item) => item.col1)) + 1;
	columns = Array.from({ length: numColumns }, () => []);
	items.forEach((item) => columnRange(item).forEach((c) => columns[c].push(item)));
	columns.forEach((column, c) => column.forEach((item, i) => (item.orders[c - item.col0] = i)));

	// Horizontal geometry: each column is as wide as its widest node
	columnWidth = columns.map((column) =>
		Math.max(
			...column.filter((item) => item.node).map((item) => nodeWidth(item.node!)),
			column.some((item) => item.node) ? 0 : NODE_WIDTH
		)
	);
	columnX = [];
	columnWidth.reduce((x, width, c) => {
		columnX[c] = x;
		return x + width + NODE_DISTANCE_BETWEEN;
	}, 0);
}

/**
 * Move stacked nodes directly after the node they are stacked below.
 */
function placeStackedNodes(column: Item[]): Item[] {
	const result: Item[] = [];
	const append = (item: Item) => {
		result.push(item);
		item.stacked.forEach(append);
	};
	column.forEach((item) => {
		if (!item.host) append(item);
	});
	return result;
}

// ===================================
// Section: Crossing reduction (order)
// ===================================

/**
 * Order the items within each column to reduce link crossings, by repeatedly sorting each
 * column by the weighted barycenter of the neighbors in the previous (or next) column.
 */
function computeOrder() {
	const orderAt = (item: Item, c: number) => item.orders[c - item.col0];

	const sortColumn = (c: number, side: 'left' | 'right') => {
		const neighborCol = side === 'left' ? c - 1 : c + 1;
		const barycenters = new Map<Item, number>();
		columns[c].forEach((item) => {
			if (item.host) return;
			// A band continuing into the neighboring column keeps its order there
			if (side === 'left' ? item.col0 < c : item.col1 > c) {
				barycenters.set(item, orderAt(item, neighborCol));
				return;
			}
			const spans = item[side].filter((piece) => piece.kind === 'span');
			if (spans.length === 0) return;
			const weight = sum(spans, (piece) => piece.weight);
			const total = sum(spans, (piece) => orderAt(other(piece, item), neighborCol) * piece.weight);
			barycenters.set(item, total / weight);
		});

		// Items without neighbors keep their slot, all others are sorted by barycenter
		const movable = columns[c]
			.filter((item) => barycenters.has(item))
			.sort((a, b) => barycenters.get(a)! - barycenters.get(b)! || orderAt(a, c) - orderAt(b, c));
		let next = 0;
		const sorted = columns[c].map((item) => (barycenters.has(item) ? movable[next++] : item));
		columns[c] = placeStackedNodes(sorted);
		columns[c].forEach((item, i) => (item.orders[c - item.col0] = i));
	};

	for (let sweep = 0; sweep < NUM_ORDERING_SWEEPS; sweep++) {
		for (let c = 1; c < columns.length; c++) sortColumn(c, 'left');
		for (let c = columns.length - 2; c >= 0; c--) sortColumn(c, 'right');
	}
}

// =================================
// Section: Vertical (depth) layout
// =================================

/**
 * Vertical padding between two vertically adjacent items.
 */
function padding(upper: Item, lower: Item) {
	const inSameStack = lower.host && (lower.host === upper || lower.host === upper.host);
	if (lower.node) return inSameStack ? STACK_PADDING : NODE_PADDING; // room for the label
	if (upper.node) return BAND_NODE_PADDING;
	return BAND_PADDING;
}

/** Bottom of an item including the nodes stacked below it. */
function stackBottom(item: Item): number {
	const last = item.stacked[item.stacked.length - 1];
	return last ? stackBottom(last) : item.y + item.dy;
}

/**
 * Compute the vertical position of each item.
 * Items are stacked in the order computed before and then adjusted iteratively so that links
 * run as straight as possible.
 */
function computeDepths() {
	initializeDepths();

	// The height of the diagram is the height of the tightest packing plus some room to breathe
	const initialY = items.map((item) => item.y);
	diagramHeight = pushDown(true) * HEIGHT_SLACK;
	items.forEach((item, i) => (item.y = initialY[i]));

	resolveCollisions();
	for (let alpha = 1, i = 0; i < NUM_DEPTH_LAYOUT_ITERATIONS; ++i, alpha *= 0.95) {
		computeOffsets();
		relax('right', alpha);
		resolveCollisions();
		computeOffsets();
		relax('left', alpha);
		resolveCollisions();
	}
	computeOffsets();

	// Move the diagram to start at y = 0
	const minY = Math.min(...items.map((item) => item.y));
	items.forEach((item) => (item.y -= minY));
}

/**
 * Stack the items of each column in their order, with all columns vertically centered.
 * Bands spanning several columns start at their average position.
 */
function initializeDepths() {
	const positions = new Map<Item, number[]>();
	const columnYs = columns.map((column) => {
		let y = 0;
		return column.map((item, i) => {
			if (i > 0) y += padding(column[i - 1], item);
			const top = y;
			y += item.dy;
			return { item, top, bottom: y };
		});
	});
	const heights = columnYs.map((column) => column[column.length - 1]?.bottom ?? 0);
	const maxHeight = Math.max(0, ...heights);
	columnYs.forEach((column, c) => {
		const shift = (maxHeight - heights[c]) / 2;
		column.forEach(({ item, top }) => {
			if (!positions.has(item)) positions.set(item, []);
			positions.get(item)!.push(top + shift);
		});
	});
	items.forEach((item) => {
		const ys = positions.get(item) ?? [0];
		item.y = sum(ys, (y) => y) / ys.length;
	});
}

/**
 * Move each item towards the position where the links on the given side run horizontally.
 * Bands of back links are pulled directly below the nodes they connect.
 * Stacked nodes are not moved, they are placed below their host when resolving collisions.
 * @param side The side of the items whose links are considered.
 * @param alpha The cooling factor for the relaxation step.
 */
function relax(side: 'left' | 'right', alpha: number) {
	const sorted = items
		.filter((item) => !item.host)
		.sort(side === 'right' ? (a, b) => b.col1 - a.col1 : (a, b) => a.col0 - b.col0);
	sorted.forEach((item) => {
		let target: number;
		if (item.loopEnds) {
			const [s, t] = item.loopEnds;
			target = Math.max(stackBottom(s), stackBottom(t)) + BAND_NODE_PADDING;
		} else if (!item.node) {
			// A band runs at the level where its link leaves the source or where it enters the
			// target, whichever is closer, so that the link has only one S-curve
			const [toSource, toTarget] = [item.left[0], item.right[0]].map((piece) => {
				const neighbor = other(piece, item);
				return neighbor.y + offsetAt(piece, neighbor) - offsetAt(piece, item);
			});
			target = Math.abs(toSource - item.y) <= Math.abs(toTarget - item.y) ? toSource : toTarget;
		} else {
			let weightedY = 0;
			let totalWeight = 0;
			item[side].forEach((piece) => {
				if (piece.kind !== 'span') return;
				const neighbor = other(piece, item);
				const y = neighbor.y + offsetAt(piece, neighbor) - offsetAt(piece, item);
				weightedY += y * piece.weight;
				totalWeight += piece.weight;
			});
			if (totalWeight === 0) return;
			target = weightedY / totalWeight;
		}
		item.y += (target - item.y) * alpha;
	});
}

/**
 * Place the items from top to bottom, each one directly below the lowest item placed so far in
 * any of its columns, but not above y = 0. Stacked nodes are placed directly below their host.
 * @param tight Whether to ignore the current positions and pack the items as tightly as possible.
 * @returns The bottom of the lowest item.
 */
function pushDown(tight: boolean): number {
	const lastItem: (Item | null)[] = columns.map(() => null);
	const lastBottom: number[] = columns.map(() => 0);

	const place = (item: Item, minY: number) => {
		let y = Math.max(minY, 0);
		for (let c = item.col0; c <= item.col1; c++) {
			const last = lastItem[c];
			if (last) y = Math.max(y, lastBottom[c] + padding(last, item));
		}
		item.y = y;
		for (let c = item.col0; c <= item.col1; c++) {
			lastItem[c] = item;
			lastBottom[c] = y + item.dy;
		}
		item.stacked.forEach((stacked) => place(stacked, 0));
	};
	items
		.filter((item) => !item.host)
		.sort((a, b) => a.y - b.y)
		.forEach((item) => place(item, tight ? 0 : item.y));
	return Math.max(0, ...lastBottom);
}

/**
 * Place the items from bottom to top, each one (with the nodes stacked below it) directly above
 * the highest item placed so far in any of its columns, but not below the height of the diagram.
 */
function pushUp() {
	const nextItem: (Item | null)[] = columns.map(() => null);
	const nextTop: number[] = columns.map(() => diagramHeight);

	const moveBy = (item: Item, delta: number) => {
		item.y += delta;
		item.stacked.forEach((stacked) => moveBy(stacked, delta));
	};
	const lowest = (item: Item): Item =>
		item.stacked.length ? lowest(item.stacked[item.stacked.length - 1]) : item;

	items
		.filter((item) => !item.host)
		.sort((a, b) => b.y - a.y)
		.forEach((item) => {
			const bottom = lowest(item);
			let limit = diagramHeight;
			for (let c = item.col0; c <= item.col1; c++) {
				const next = nextItem[c];
				if (next) limit = Math.min(limit, nextTop[c] - padding(bottom, next));
			}
			const overlap = stackBottom(item) - limit;
			if (overlap > 0) moveBy(item, -overlap);
			for (let c = item.col0; c <= item.col1; c++) {
				nextItem[c] = item;
				nextTop[c] = item.y;
			}
		});
}

/**
 * Resolve overlaps between items, keeping the diagram within its height if possible.
 */
function resolveCollisions() {
	pushDown(false);
	pushUp();
	pushDown(false);
}

/**
 * Compute the vertical offsets of the pieces of links within the stacks of their items.
 * Spans are sorted by the position of the item at their other end. Turns are placed at the top
 * (if they lead upwards) or at the bottom (if they lead downwards) of the stack, the closest one
 * at the outside, so that nested turns do not cross.
 */
function computeOffsets() {
	items.forEach((item) => {
		(['left', 'right'] as const).forEach((side) => {
			const pieces = item[side];
			if (showStructureOnly) {
				pieces.forEach((piece) => setOffsetAt(piece, item, (item.dy - piece.dy) / 2));
				return;
			}
			if (pieces.length === 1) {
				setOffsetAt(pieces[0], item, 0);
				return;
			}
			const rank = (piece: Piece) => {
				if (piece.kind === 'span' || piece.kind === 'side') return 1;
				return center(other(piece, item)) < center(item) ? 0 : 2;
			};
			pieces.sort((p, q) => {
				const rankDiff = rank(p) - rank(q);
				if (rankDiff !== 0) return rankDiff;
				const diff = center(other(p, item)) - center(other(q, item));
				return p.kind === 'span' ? diff : -diff;
			});
			let offset = 0;
			pieces.forEach((piece) => {
				setOffsetAt(piece, item, offset);
				offset += piece.dy;
			});
		});
	});
}

/**
 * Place attached nodes beside their anchor, at the height where their links attach to it, so
 * that these links run straight.
 */
function positionAttachedItems() {
	attachedItems.forEach((item) => {
		const { anchor, side } = item.attached!;
		const pieces = side === 'right' ? item.left : item.right;
		const top = Math.min(...pieces.map((piece) => offsetAt(piece, anchor)));
		item.y = anchor.y + top;
		pieces.forEach((piece) => setOffsetAt(piece, item, offsetAt(piece, anchor) - top));
	});
}

// ======================
// Section: Link paths
// ======================

/**
 * SVG path of a triangular arrowhead centered at (x, y), pointing in direction (dx, dy).
 * @param size Length of the arrowhead.
 */
function arrowhead(x: number, y: number, dx: number, dy: number, size: number) {
	const norm = Math.hypot(dx, dy);
	if (norm < EPS) return '';
	const [ux, uy] = [dx / norm, dy / norm];
	const [tipX, tipY] = [x + (ux * size) / 2, y + (uy * size) / 2];
	const [baseX, baseY] = [x - (ux * size) / 2, y - (uy * size) / 2];
	const w = size * 0.45;
	const f = (v: number) => v.toFixed(2);
	return (
		`M${f(tipX)},${f(tipY)}L${f(baseX - uy * w)},${f(baseY + ux * w)}` +
		`L${f(baseX + uy * w)},${f(baseY - ux * w)}Z`
	);
}

/**
 * Compute the SVG paths of all links and the bounds of the diagram.
 * Links are drawn as strokes along their center line. Where links run backwards (turns and
 * links to attached nodes), arrowheads show the direction of the flow.
 */
function computePaths() {
	positionAttachedItems();
	paths = new Map();
	arrows = new Map();
	let x0 = 0;
	let x1 = Math.max(0, ...items.map((item) => rightX(item)));
	const y0 = Math.min(0, ...items.map((item) => item.y));
	const y1 = Math.max(0, ...items.map((item) => item.y + item.dy));

	links.forEach((link) => {
		const { pieces } = routes.get(link)!;
		const half = link.dy / 2;
		const first = pieces[0];

		const startsLeft = first.kind === 'turnLeft' || first.kind === 'side';
		let x = startsLeft ? leftX(first.a) : rightX(first.a);
		let y = first.a.y + first.ay + half;
		let d = `M${x},${y}`;
		let arrowPath = '';
		const arrowSize = (maxSize: number) =>
			Math.min(maxSize, Math.max(ARROW_SIZE * 0.6, Math.min(ARROW_SIZE, link.dy * 0.8)));
		const curveTo = (nx: number, ny: number) => {
			const xm = (x + nx) / 2;
			d += `C${xm},${y} ${xm},${ny} ${nx},${ny}`;
			x = nx;
			y = ny;
		};
		const turnTo = (nx: number, ny: number, direction: 1 | -1) => {
			// Approximately a half circle: control points at 4/3 of the radius
			const extent = Math.min(MAX_TURN_EXTENT, Math.max((2 / 3) * Math.abs(ny - y), half + 2));
			const cx = direction > 0 ? Math.max(x, nx) + extent : Math.min(x, nx) - extent;
			d += `C${cx},${y} ${cx},${ny} ${nx},${ny}`;
			// Arrowhead at the middle of the curve, in the direction of its tangent
			if (Math.abs(ny - y) > 1) {
				const [mx, my] = [(x + nx) / 8 + (3 / 4) * cx, (y + ny) / 2];
				arrowPath += arrowhead(mx, my, nx - x, 2 * (ny - y), arrowSize(ARROW_SIZE));
			}
			x0 = Math.min(x0, cx - half);
			x1 = Math.max(x1, cx + half);
			x = nx;
			y = ny;
		};
		const horizontalTo = (nx: number) => {
			d += `H${nx}`;
			x = nx;
		};

		pieces.forEach((piece, i) => {
			const { b } = piece;
			const by = b.y + piece.by + half;
			if (piece.kind === 'span') curveTo(leftX(b), by);
			else if (piece.kind === 'turnRight') turnTo(rightX(b), by, 1);
			else if (piece.kind === 'turnLeft') turnTo(leftX(b), by, -1);
			else {
				// Straight to the left, with an arrowhead in the gap between the two nodes
				const nx = rightX(b);
				arrowPath += arrowhead((x + nx) / 2, y, -1, 0, arrowSize((x - nx) * 0.8));
				horizontalTo(nx);
			}

			// Run through a band to the edge where the next piece leaves it
			const next = pieces[i + 1];
			if (next) horizontalTo(next.kind === 'turnLeft' ? leftX(b) : rightX(b));
		});
		paths.set(link, d);
		arrows.set(link, arrowPath);
	});

	bounds = { x0, y0, x1, y1 };
}

/**
 * Copy the computed positions to the real nodes and links.
 */
function updateNodes() {
	nodes.forEach((node) => {
		const item = itemOf.get(node)!;
		node.x = leftX(item);
		node.width = itemWidth(item);
		node.y = item.y;
		node.dy = item.dy;
	});
	links.forEach((link) => {
		const { pieces } = routes.get(link)!;
		link.sy = pieces[0].ay;
		link.ty = pieces[pieces.length - 1].by;
	});
}

// ============================
// Section: Interface functions
// ============================

/**
 * Update the layout of the Sankey diagram.
 * @param inputNodes The updated nodes of the diagram.
 * @param inputLinks The updated links of the diagram.
 */
export function updateSankeyLayout(
	inputNodes: SankeyNode[],
	inputLinks: SankeyLink[],
	inputShowStructureOnly: boolean
) {
	nodes = inputNodes;
	links = inputLinks;
	showStructureOnly = inputShowStructureOnly;

	computeNodeLinks();
	computeNodeValues();
	filterEmptyNodes();
	resolveStacks();
	markCycles();
	computeHeights();
	buildLayeredGraph(computeNodeColumns());
	computeOrder();
	computeDepths();
	computePaths();
	updateNodes();
}

/**
 * Update the vertical position of a node in the Sankey diagram.
 * Nodes stacked below the node move along with it.
 * @param node_idx The index of the node to update.
 * @param new_y The new y coordinate of the node.
 */
export function updateNodePosition(node_idx: number, new_y: number) {
	if (node_idx < 0 || node_idx >= nodes.length) return;
	const item = itemOf.get(nodes[node_idx])!;
	const delta = new_y - item.y;
	const move = (moved: Item) => {
		moved.y += delta;
		moved.stacked.forEach(move);
	};
	move(item);
	computeOffsets();
	computePaths();
	updateNodes();
}

/**
 * Get the bounds of the diagram, including the turns of links.
 */
export function getBounds(): SankeyBounds {
	return bounds;
}

/**
 * Label text of a node. Attached nodes are next to their anchor, so the anchor's label is
 * omitted from the beginning of their label (e.g. "inflow" instead of "pumped_hydro_inflow").
 */
function labelText(node: SankeyNode) {
	const anchor = attachedTo.get(node)?.anchor;
	if (!anchor || !node.label.startsWith(anchor.label)) return node.label;
	const rest = node.label.slice(anchor.label.length).replace(/^[\s_-]+/, '');
	return rest || node.label;
}

/**
 * Get the final nodes and links of the Sankey diagram.
 * @returns The final nodes and links with all properties initialized and positions computed by the layout algorithm.
 */
export function getFinalNodesAndLinks(): [RawSankeyNode[], RawSankeyLink[]] {
	const linkIndex = new Map(links.map((link, i) => [link, i]));
	const finalNodes = nodes.map((node) => ({
		label: node.label,
		color: node.color,
		value: node.value,
		unit: node.unit,
		unitSuffix: node.unitSuffix,
		showTotal: node.showTotal,
		opacity: node.opacity,
		showLabel: node.showLabel,
		labelText: labelText(node),
		labelBelow: attachedTo.has(node),
		focusOnHover: node.focusOnHover,
		prominentLabel: node.prominentLabel,
		x: node.x,
		y: node.y,
		dy: node.dy,
		width: node.width,
		linksIn: node.linksIn.map((link) => linkIndex.get(link)!),
		linksOut: node.linksOut.map((link) => linkIndex.get(link)!)
	}));
	const nodeIndex = new Map(nodes.map((node, i) => [node, i]));
	const finalLinks = links.map((link) => ({
		source: finalNodes[nodeIndex.get(link.source)!],
		target: finalNodes[nodeIndex.get(link.target)!],
		value: link.value,
		color: link.color,
		unit: link.unit,
		causesCycle: link.causesCycle,
		dy: link.dy,
		sy: link.sy,
		ty: link.ty,
		path: paths.get(link) ?? '',
		arrows: arrows.get(link) ?? ''
	}));
	return [finalNodes, finalLinks];
}
