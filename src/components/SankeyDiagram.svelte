<script lang="ts">
	import { onDestroy, onMount, untrack, type Snippet } from 'svelte';
	import { pointer, select } from 'd3-selection';
	import { zoom as d3zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom';
	import { drag as d3drag, type DragBehavior } from 'd3-drag';
	import { sum } from 'd3';

	import type {
		SankeyNode,
		SankeyLink,
		PartialSankeyLink,
		RawSankeyNode,
		RawSankeyLink
	} from '$lib/types';
	import {
		getBounds,
		getFinalNodesAndLinks,
		NODE_DISTANCE_BETWEEN,
		NODE_WIDTH,
		updateNodePosition,
		updateSankeyLayout,
		type SankeyBounds
	} from '$lib/sankeyDiagram';
	import { exportAsSVG } from '$lib/export';
	import { debounce } from '$lib/debounce';
	import { EPS } from '$lib/constants';
	import { getURLHash, removeURLHash, updateURLHash } from '$lib/queryParams.svelte';

	import Tooltip from './Tooltip.svelte';
	import ContentBox from './ContentBox.svelte';
	import HelpTooltip from './HelpTooltip.svelte';
	import type { ContextMenuItem } from './ContextMenu.svelte';
	import ContextMenu from './ContextMenu.svelte';

	let width = $state(936);
	let height = $state(800);

	let svg = $state<SVGSVGElement>();

	/** Duration (ms) of the highlight of a carrier after it was focused via the legend */
	const FLASH_DURATION = 900;
	/** Duration (ms) of fading the highlight in and out */
	const FLASH_FADE = 250;
	const FLASH_TRANSITION = `opacity ${FLASH_FADE}ms, stroke-opacity ${FLASH_FADE}ms`;

	export interface LegendItem {
		color: string;
		carrier: string;
		/** Whether the carrier is shown in the diagram; inactive carriers are struck through */
		active: boolean;
	}

	interface Props {
		id?: string;
		nodes: Partial<SankeyNode>[];
		links: PartialSankeyLink[];
		legendItems?: LegendItem[];
		getContextMenuItems: (node: RawSankeyNode) => ContextMenuItem[];
		/** Called when a node is clicked (without dragging it) */
		onNodeClick?: (node: RawSankeyNode) => void;
		/** Hint at the bottom of a node's tooltip, e.g. telling what clicking the node does */
		getNodeClickHint?: (node: RawSankeyNode) => string | null;
		/**
		 * Called when an inactive legend item is clicked (e.g. to add the carrier). Clicking an
		 * active item focuses its carrier in the diagram.
		 */
		onLegendClick?: (item: LegendItem) => void;
		/** Help text of the legend */
		legendHelpText?: string | Snippet;
	}

	let {
		id = 'diagram',
		nodes: initialNodes,
		links: initialLinks,
		legendItems,
		getContextMenuItems,
		onNodeClick,
		getNodeClickHint,
		onLegendClick,
		legendHelpText = 'Click on legend items to focus on them in the diagram.'
	}: Props = $props();

	let debounceLayoutDiagram = debounce(layoutDiagram, 100);

	$effect(() => {
		showStructureOnly;
		if (initialNodes.length) {
			untrack(() => {
				toFullNodesAndLinks(initialNodes, initialLinks);
				debounceLayoutDiagram();
			});
		}
	});

	// Full nodes and links with all properties initialized
	// It's not reactive, because it contains cyclic references
	let fullNodes: SankeyNode[] = [];
	let fullLinks: SankeyLink[] = [];

	// Final nodes and links with positions computed by the layout algorithm with Svelte reactivity
	// They are only replaced as a whole, and raw state keeps the identity of the nodes referenced
	// by the links (deep state would wrap them in different proxies)
	let nodes: RawSankeyNode[] = $state.raw([]);
	let links: RawSankeyLink[] = $state.raw([]);

	/**
	 * Convert partial nodes and links to full nodes and links and initialize missing properties.
	 * @param partialNodes
	 * @param partialLinks
	 */
	function toFullNodesAndLinks(
		partialNodes: Partial<SankeyNode>[],
		partialLinks: PartialSankeyLink[]
	): void {
		fullNodes = partialNodes.map((node) => ({
			label: node.label ?? 'Unnamed',
			color: node.color ?? '#ccc',
			id: node.id ?? '',
			value: 0,
			unit: node.unit ?? '',
			unitSuffix: node.unitSuffix ?? false,
			stickTo: node.stickTo ?? null,
			showTotal: node.showTotal ?? true,
			widthFactor: node.widthFactor ?? 1,
			opacity: node.opacity ?? 1,
			showLabel: node.showLabel ?? true,
			stackBelow: node.stackBelow ?? null,
			attachTo: node.attachTo ?? null,
			focusOnHover: node.focusOnHover ?? true,
			prominentLabel: node.prominentLabel ?? false,
			linksIn: [],
			linksOut: [],
			x: 0,
			y: 0,
			dy: 0,
			width: 0
		}));
		fullLinks = partialLinks.flatMap((link) => {
			if (!showStructureOnly && link.value < EPS) {
				return [];
			}
			let source = fullNodes.find((n) => n.id === link.source.id && n.label === link.source.label);
			let target = fullNodes.find((n) => n.id === link.target.id && n.label === link.target.label);
			if (!source || !target) {
				console.warn('Link refers to unknown node', link);
				return [];
			}
			return [
				{
					source,
					target,
					value: link.value,
					color: link.color,
					unit: link.unit,
					causesCycle: false,
					dy: 0,
					sy: 0,
					ty: 0
				}
			];
		});
	}

	/**
	 * Layout the diagram by computing node and link positions.
	 */
	function layoutDiagram() {
		updateSankeyLayout(fullNodes, fullLinks, showStructureOnly);
		[nodes, links] = getFinalNodesAndLinks();
		bounds = getBounds();
		updateZoomAfterLayout();
	}

	/** Whether the carrier given in the URL hash has been focused (only done on the first layout) */
	let hashFocused = false;

	/**
	 * After a new layout, the previous zoom does not fit anymore. Focus the carrier that was just
	 * added via the legend, or on the first layout the carrier given in the URL hash. Otherwise,
	 * show the whole diagram.
	 */
	function updateZoomAfterLayout() {
		if (nodes.length === 0) return;
		if (pendingFocus) {
			const focused = focusCarrier(pendingFocus);
			if (focused) {
				pendingFocus = null;
				flash(focused);
				return;
			}
		}
		const hash = hashFocused ? null : getURLHash();
		hashFocused = true;
		if (!hash || !focusCarrier(hash)) resetZoom();
	}

	// ==============
	// Derived values
	// ==============

	/** Margin around the diagram, also leaves room for the labels of the topmost nodes */
	const MARGIN = 14;

	/** Bounds of the diagram as computed by the layout algorithm */
	let bounds: SankeyBounds = $state({ x0: 0, y0: 0, x1: 0, y1: 0 });

	/** The viewBox of the SVG, i.e. the bounds plus the margin */
	let viewBox = $derived({
		x: bounds.x0 - MARGIN,
		y: bounds.y0 - MARGIN,
		width: Math.max(1, bounds.x1 - bounds.x0 + 2 * MARGIN),
		height: Math.max(1, bounds.y1 - bounds.y0 + 2 * MARGIN)
	});

	/**
	 * Whether a color is dark, so that text on it should be white.
	 * @param color Color in the format "rgb(r, g, b)"
	 * @param opacity Opacity of the color, which is drawn on a white background
	 */
	function isDarkBackground(color: string, opacity: number = 1): boolean {
		// Parse the rgb color
		let r: number, g: number, b: number;
		let regex = /^rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/;
		const match = color.match(regex);
		if (match) {
			// Blend with the white background
			[r, g, b] = [match[1], match[2], match[3]].map(
				(value) => parseInt(value, 10) * opacity + 255 * (1 - opacity)
			);
		} else {
			// Invalid format
			return false;
		}

		// Calculate the luminance using the formula from: https://www.w3.org/TR/AERT/#color-contrast
		const luminance = 0.299 * r + 0.587 * g + 0.114 * b;

		// Define that a color is dark if its luminance is less than this threshold
		return luminance < 85;
	}

	// ===================
	// Responsive behavior
	// ===================

	/**
	 * Handle window resize events by updating the SVG dimensions and re-layout the diagram.
	 */
	function handleSize() {
		if (!svg) return;
		const { width: w, height: h } = svg.parentElement!.getBoundingClientRect();
		width = w;
		height = h;
		debounceLayoutDiagram();
	}

	onMount(handleSize);

	/**
	 * Resize observer to resize the diagram when the user resizes the container.
	 */
	const resizeObserver = new ResizeObserver(handleSize);
	onMount(() => {
		if (svg && svg.parentElement) {
			resizeObserver.observe(svg.parentElement);
		}
	});
	onDestroy(() => {
		resizeObserver.disconnect();
	});

	// ===================================
	// Zoom and pan behavior using d3-zoom
	// ===================================

	/**
	 * Zoom behavior using d3-zoom.
	 */
	let transform: string = $state(zoomIdentity.toString());
	/** Current zoom factor */
	let zoomScale = $state(1);
	let zoomBehavior = d3zoom()
		.scaleExtent([1, Infinity])
		.on('zoom', (event) => {
			transform = event.transform.toString();
			zoomScale = event.transform.k;
			updateActiveNodeRect();
			removeURLHash();
		})
		.on('end', () => {
			updateActiveNodeRect();
		}) as unknown as ZoomBehavior<SVGSVGElement, unknown>;

	/**
	 * Update the zoom behavior's translate extent when the diagram content changes.
	 */
	$effect(() => {
		zoomBehavior = zoomBehavior.translateExtent([
			[viewBox.x, viewBox.y],
			[viewBox.x + viewBox.width, viewBox.y + viewBox.height]
		]);
	});

	/**
	 * Apply the zoom behavior to the SVG element after it is mounted.
	 */
	onMount(() => {
		if (!svg) return;
		select(svg).call(zoomBehavior);
	});

	/**
	 * Reset the zoom to the initial state.
	 */
	export function resetZoom() {
		if (!svg) return;
		select(svg).call(zoomBehavior.transform, zoomIdentity);
	}

	/**
	 * Focus the view on a specific carrier by zooming and centering on its node.
	 * @param carrier
	 */
	function focusCarrier(carrier: string) {
		// Find the target node by carrier label
		const targetNode = nodes.find((node) => node.label === carrier);
		if (!targetNode || !svg) return;

		// Compute the scale and translation to center the target node
		const rectWidth = 3 * NODE_WIDTH + 2 * NODE_DISTANCE_BETWEEN + 8;
		const scale = Math.max(1, viewBox.width / rectWidth);
		const centerX = viewBox.x + viewBox.width / 2;
		const centerY = viewBox.y + viewBox.height / 2;
		const translateX = centerX - (targetNode.x + targetNode.width / 2) * scale;
		const translateY = centerY - (targetNode.y + targetNode.dy / 2) * scale;

		// Apply the zoom transformation
		const selection = select(svg as SVGSVGElement);
		zoomBehavior.transform(selection, zoomIdentity.translate(translateX, translateY).scale(scale));

		// Update URL hash with the focused carrier
		updateURLHash(carrier);
		return targetNode;
	}

	/** Carrier to focus once it is part of the diagram (after it was added via the legend) */
	let pendingFocus: string | null = null;

	/**
	 * Handle a click on a legend item: focus its carrier and flash its highlight. Inactive items
	 * are passed to `onLegendClick` (e.g. to add the carrier) and focused once they are shown.
	 */
	function clickLegendItem(item: LegendItem) {
		if (item.active === false && onLegendClick) {
			pendingFocus = item.carrier;
			onLegendClick(item);
			return;
		}
		const node = focusCarrier(item.carrier);
		if (node) flash(node);
	}

	// ==================
	// Drag node behavior
	// ==================

	/**
	 * Drag behavior using d3-drag.
	 */
	let dragBehavior = d3drag().on('drag', function (event) {
		// Bring the node to the front once it is actually dragged. Doing this on mousedown would
		// detach the element and prevent the click event of a click without dragging.
		if (this.parentNode && this.parentNode.lastChild !== this) {
			this.parentNode.appendChild(this);
			removeURLHash();
		}
		const idx = Number((this as SVGGElement).dataset.idx);
		if (isNaN(idx)) return;
		onDragNode(event, idx);
		updatePointerPosition(event);
	}) as unknown as DragBehavior<SVGRectElement, unknown, unknown>;

	/**
	 * Apply the drag behavior to the nodes after they are rendered.
	 */
	$effect(() => {
		nodes;
		if (!svg) return;
		select(svg).selectAll<SVGRectElement, unknown>('.node').call(dragBehavior);
	});

	/**
	 * Handle node drag events to update the node's y position.
	 * @param event
	 * @param idx
	 */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	function onDragNode(event: any, idx: number) {
		if (event.clientY === 0 || idx < 0 || idx >= nodes.length) return;
		const new_y = nodes[idx].y + event.dy;
		const constrained_y = Math.max(0, new_y);
		updateNodePosition(idx, constrained_y);
		[nodes, links] = getFinalNodesAndLinks();
	}

	// ================
	// Tooltip behavior
	// ================

	/**
	 * Track the mouse pointer position relative to the SVG element.
	 */
	let pointerPosition: [number, number] | null = $state(null);
	function updatePointerPosition(event: MouseEvent) {
		if (!svg) return;
		pointerPosition = pointer(event, svg.parentElement);
	}

	/**
	 * Bounding client rect of the SVG element, used to compute the tooltip position.
	 */
	let svgRect: DOMRect | null = $state(null);
	function updateSvgRect() {
		if (!svg) return;
		svgRect = svg.getBoundingClientRect();
	}
	onMount(updateSvgRect);

	/**
	 * The currently active node under the mouse pointer, or null if none.
	 * Also compute the bounding rect of the active node for tooltip positioning.
	 */
	let activeNode: RawSankeyNode | null = $derived.by(() => {
		if (!pointerPosition || !svg) return null;
		let [x, y] = pointerPosition;
		let svgRect = svg.getBoundingClientRect();
		let lastNode = select(svg)
			.selectAll<SVGRectElement, unknown>('.node')
			.nodes()
			.findLast((node) => {
				let rect = node.getBoundingClientRect();
				let nodeX = rect.left - svgRect.left;
				let nodeY = rect.top - svgRect.top;
				return x >= nodeX && x <= nodeX + rect.width && y >= nodeY && y <= nodeY + rect.height;
			});
		if (!lastNode) return null;
		let idx = Number(lastNode.dataset.idx);
		if (isNaN(idx) || idx < 0 || idx >= nodes.length) return null;
		return nodes[idx];
	});
	let activeNodeRect: DOMRect | null = $state(null);
	function updateActiveNodeRect() {
		if (activeNode === null || !svg) return;
		const idx = nodes.findIndex((n) => n === activeNode);
		if (idx === -1) return;
		const node = select(svg)
			.selectAll<SVGRectElement, unknown>(`.node[data-idx="${idx}"]`)
			.nodes()[0];
		if (!node) return;
		activeNodeRect = node.getBoundingClientRect();
	}
	$effect(updateActiveNodeRect);

	/**
	 * Compute the tooltip position based on the active node's bounding rect.
	 * The tooltip is centered horizontally above the node, with a vertical offset.
	 * If the node is in the upper half of the SVG, the tooltip is shown below the node instead.
	 */
	let tooltipX = $derived.by(() => {
		if (activeNodeRect === null || svgRect === null) return 0;
		return activeNodeRect.left - svgRect.left + activeNodeRect.width / 2;
	});
	let tooltipY = $derived.by(() => {
		if (activeNodeRect === null || svgRect === null) return 0;
		return activeNodeRect.top - svgRect.top + activeNodeRect.height / 2;
	});
	let tooltipYOffset = $derived.by(() => {
		if (activeNodeRect === null) return 0;
		return activeNodeRect.height / 2;
	});
	let tooltipOnTop = $derived.by(() => {
		if (activeNodeRect === null || svgRect === null) return false;
		return activeNodeRect.top - svgRect.top > height / 2;
	});

	/**
	 * Generate a title string for a link.
	 * @param link
	 */
	function linkTitle(link: RawSankeyLink): string {
		return `${link.source.label} → ${link.target.label}:\n${link.value.toFixed(3)} ${link.unit}`;
	}

	// ==================
	// Highlight on hover
	// ==================

	/** Index of the link under the mouse pointer, or null if none */
	let hoveredLink: number | null = $state(null);

	/** Links to draw, the thinnest on top, together with their index */
	let sortedLinks = $derived(
		links.map((link, idx) => ({ link, idx })).toSorted((a, b) => b.link.value - a.link.value)
	);

	/** Node that is briefly highlighted as if hovered, e.g. after clicking on the legend */
	let flashedNode: RawSankeyNode | null = $state(null);

	/**
	 * The node whose neighborhood is highlighted while everything else is greyed out: the hovered
	 * node (if it has `focusOnHover`, e.g. a carrier) or the flashed node.
	 */
	let focusedNode: RawSankeyNode | null = $derived(
		activeNode?.focusOnHover ? activeNode : flashedNode
	);

	/**
	 * A hovered node without `focusOnHover` (e.g. a technology). Like a hovered link, only the node
	 * and its links are made more opaque, without changing anything else.
	 */
	let hoveredNode: RawSankeyNode | null = $derived(
		activeNode && !activeNode.focusOnHover ? activeNode : null
	);

	/** Indices of the links of the focused node. Null if no node is focused. */
	let highlightedLinks: Set<number> | null = $derived.by(() => {
		if (!focusedNode) return null;
		return new Set([...focusedNode.linksIn, ...focusedNode.linksOut]);
	});

	/** The focused node and the nodes connected to it */
	let highlightedNodes: Set<RawSankeyNode> | null = $derived.by(() => {
		const node = focusedNode;
		if (!node || !highlightedLinks) return null;
		const connected = [...highlightedLinks].flatMap((idx) => [
			links[idx].source,
			links[idx].target
		]);
		return new Set<RawSankeyNode>([node, ...connected]);
	});

	/** Whether highlight changes are animated (only while flashing, so hovering stays direct) */
	let animateHighlight = $state(false);
	let flashTimeouts: ReturnType<typeof setTimeout>[] = [];

	/** Briefly highlight a node as if it was hovered for a moment. */
	function flash(node: RawSankeyNode) {
		flashTimeouts.forEach(clearTimeout);
		animateHighlight = true;
		flashedNode = node;
		flashTimeouts = [
			setTimeout(() => (flashedNode = null), FLASH_DURATION),
			setTimeout(() => (animateHighlight = false), FLASH_DURATION + FLASH_FADE)
		];
	}
	onDestroy(() => flashTimeouts.forEach(clearTimeout));

	/**
	 * Opacity of a link. When a node is focused, its links are highlighted and all others are
	 * greyed out. A hovered link, or the links of a hovered technology, are only made more opaque,
	 * without changing anything else.
	 */
	function linkOpacity(idx: number): number {
		if (highlightedLinks) return highlightedLinks.has(idx) ? 0.6 : 0.07;
		const isHovered =
			hoveredLink === idx ||
			(hoveredNode && (hoveredNode.linksIn.includes(idx) || hoveredNode.linksOut.includes(idx)));
		return isHovered ? 0.5 : 0.3;
	}

	/** Opacity of the arrowheads of a link, a bit stronger than the link itself */
	function arrowOpacity(idx: number): number {
		return Math.min(1, linkOpacity(idx) * 2);
	}

	function nodeFade(node: RawSankeyNode): number {
		if (!highlightedNodes) return 1;
		return highlightedNodes.has(node) ? 1 : 0.25;
	}

	/** Fill opacity of a node, which is increased while a (transparent) node is hovered */
	function nodeFillOpacity(node: RawSankeyNode): number {
		return node === hoveredNode ? Math.min(1, node.opacity + 0.35) : node.opacity;
	}

	// ======
	// Labels
	// ======

	/** Font size of labels, in diagram units */
	const FONT_SIZE = 9;
	/** On-screen font size (px) that prominent labels (e.g. of carriers) keep when zoomed out */
	const PROMINENT_FONT_SIZE_PX = 14;
	const LINE_HEIGHT = 1.2;
	/** Vertical padding of a label inside its node */
	const LABEL_PADDING = 2;

	/** Size of one diagram unit on the screen (in px) */
	let screenScale = $derived(Math.min(width / viewBox.width, height / viewBox.height) * zoomScale);

	/** Width of texts with a font size of 1, measured once per text */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache, not state
	const textWidths = new Map<string, number>();
	let measureContext: CanvasRenderingContext2D | null = null;
	function textWidth(text: string): number {
		if (!textWidths.has(text)) {
			measureContext ??= document.createElement('canvas').getContext('2d');
			let width = text.length * 0.6;
			if (measureContext) {
				measureContext.font = '100px sans-serif';
				width = measureContext.measureText(text).width / 100;
			}
			textWidths.set(text, width);
		}
		return textWidths.get(text)!;
	}

	interface LabelLayout {
		lines: string[];
		fontSize: number;
		/** Position of the first line */
		y: number;
		baseline: 'middle' | 'auto' | 'hanging';
		inside: boolean;
	}

	/**
	 * Layout of a node's label: the label and (if shown) the unit on a second line. The label is
	 * drawn inside the node if it fits, otherwise above it (or below it, for attached nodes).
	 * Prominent labels inside their node grow when zoomed out, as far as the node leaves room for
	 * them, so they always stay within the node they belong to.
	 */
	function labelLayout(node: RawSankeyNode): LabelLayout {
		const lines = node.unitSuffix ? [node.labelText, `[${node.unit}]`] : [node.labelText];
		const linesHeight = (lines.length - 1) * LINE_HEIGHT + 1;

		const inside = node.dy >= linesHeight * FONT_SIZE + 2 * LABEL_PADDING;
		if (inside) {
			let fontSize = FONT_SIZE;
			if (node.prominentLabel) {
				const wanted = PROMINENT_FONT_SIZE_PX / screenScale;
				const widest = Math.max(...lines.map(textWidth));
				const fitsWidth = (node.width - 2 * LABEL_PADDING) / widest;
				const fitsHeight = (node.dy - 2 * LABEL_PADDING) / linesHeight;
				fontSize = Math.max(FONT_SIZE, Math.min(wanted, fitsWidth, fitsHeight));
			}
			const y = node.y + node.dy / 2 - ((lines.length - 1) * LINE_HEIGHT * fontSize) / 2;
			return { lines, fontSize, y, baseline: 'middle', inside };
		}
		if (node.labelBelow) {
			const y = node.y + node.dy + 2;
			return { lines, fontSize: FONT_SIZE, y, baseline: 'hanging', inside };
		}
		const y = node.y - 2 - (lines.length - 1) * LINE_HEIGHT * FONT_SIZE;
		return { lines, fontSize: FONT_SIZE, y, baseline: 'auto', inside };
	}

	// ===================
	// Show only structure
	// ===================

	let showStructureOnly = $state(false);

	export function getShowStructureOnly(): boolean {
		return showStructureOnly;
	}

	export function toggleShowStructureOnly() {
		showStructureOnly = !showStructureOnly;
	}

	// ===================
	// Download SVG
	// ===================

	export function downloadSVG() {
		if (!svg) return;
		exportAsSVG(svg, 'sankey_diagram.svg');
	}

	// ===================
	// Context Menu
	// ===================

	let contextMenuX = $state(0);
	let contextMenuY = $state(0);
	let contextMenuOpen = $state(false);
	let contextMenuItems: ContextMenuItem[] = $state([]);

	function openContextMenu(event: MouseEvent, node: RawSankeyNode) {
		event.preventDefault();
		event.stopPropagation();
		contextMenuX = event.clientX;
		contextMenuY = event.clientY;
		contextMenuItems = getContextMenuItems(node);
		contextMenuOpen = contextMenuItems.length > 0;
	}

	function closeContextMenu() {
		contextMenuOpen = false;
	}

	onMount(() => {
		window.addEventListener('click', closeContextMenu);
	});

	onDestroy(() => {
		window.removeEventListener('click', closeContextMenu);
	});
</script>

<svelte:window onresize={handleSize} onscroll={updateSvgRect} />

<ContentBox class="flex">
	<h2 class="me-4 flex items-start text-lg font-bold">
		<span class="me-2">Legend</span>
		<HelpTooltip>
			{#if typeof legendHelpText === 'string'}
				{legendHelpText}
			{:else}
				{@render legendHelpText()}
			{/if}
		</HelpTooltip>
	</h2>
	{#if legendItems && legendItems.length > 0}
		<div class="flex flex-wrap gap-2">
			{#each legendItems as item (item.carrier)}
				<button
					class="flex items-center p-0 text-sm text-gray-600 dark:text-gray-400"
					onclick={() => clickLegendItem(item)}
				>
					<svg width="40" height="12" class="me-1">
						<rect width="40" height="12" fill={item.color} opacity={item.active ? 1 : 0.5} />
					</svg>
					<span class={[!item.active && 'line-through']}>{item.carrier}</span>
				</button>
			{/each}
		</div>
	{/if}
</ContentBox>

<ContentBox noPadding>
	<div class="relative resize-y overflow-y-hidden">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<svg
			{id}
			class="max-w-full"
			{width}
			{height}
			bind:this={svg}
			viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
			onmousemove={updatePointerPosition}
			onmouseleave={() => (pointerPosition = null)}
			style:font="9px sans-serif"
		>
			<g {transform}>
				<g class="links">
					{#each sortedLinks as { link, idx } (idx)}
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<path
							class="link"
							d={link.path}
							fill="none"
							style:stroke-opacity={linkOpacity(idx)}
							style:transition={animateHighlight ? FLASH_TRANSITION : null}
							style:stroke={link.color}
							style:stroke-width={Math.max(1, link.dy)}
							onmouseenter={() => (hoveredLink = idx)}
							onmouseleave={() => (hoveredLink = null)}
						>
							<title>{linkTitle(link)}</title>
						</path>
					{/each}
				</g>
				<g class="arrows" pointer-events="none">
					{#each sortedLinks as { link, idx } (idx)}
						{#if link.arrows}
							<path
								d={link.arrows}
								fill={link.color}
								style:fill-opacity={arrowOpacity(idx)}
								style:transition={animateHighlight ? FLASH_TRANSITION : null}
							/>
						{/if}
					{/each}
				</g>
				<g class="nodes">
					{#each nodes as node, idx (idx)}
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<g
							class="node"
							data-idx={idx}
							style:opacity={nodeFade(node)}
							style:transition={animateHighlight ? FLASH_TRANSITION : null}
							oncontextmenu={(event) => openContextMenu(event, node)}
							onclick={() => onNodeClick?.(node)}
						>
							<rect
								x={node.x}
								y={node.y + 0.5}
								width={node.width}
								height={Math.max(0.1, node.dy - 1)}
								fill={node.color}
								fill-opacity={nodeFillOpacity(node)}
								stroke="black"
								stroke-opacity={Math.max(0.4, nodeFillOpacity(node))}
								stroke-width="1"
							></rect>
							{#if node.showLabel}
								{@const label = labelLayout(node)}
								{@const x = node.x + node.width / 2}
								<text
									{x}
									y={label.y}
									font-size={label.fontSize}
									class={label.inside
										? isDarkBackground(node.color, nodeFillOpacity(node))
											? 'fill-white'
											: 'fill-black'
										: 'fill-black dark:fill-white'}
									text-anchor="middle"
									dominant-baseline={label.baseline}
								>
									{#each label.lines as line, i (i)}
										<tspan
											{x}
											dy={i === 0 ? 0 : LINE_HEIGHT * label.fontSize}
											dominant-baseline={label.baseline}>{line}</tspan
										>
									{/each}
								</text>
							{/if}
						</g>
					{/each}
				</g>
			</g>
		</svg>
		<!-- Tooltip -->
		{#if activeNode !== null}
			{@const clickHint = getNodeClickHint?.(activeNode)}
			<Tooltip
				x={tooltipX}
				y={tooltipY}
				yOffset={tooltipYOffset}
				isOnTop={tooltipOnTop}
				minX={0}
				maxX={width}
			>
				<div class="px-2 text-sm font-bold">
					{activeNode.label}
				</div>
				{#if activeNode.linksIn.length > 0}
					<div class={[activeNode.linksOut.length > 0 && 'border-b border-gray-400 pb-1']}>
						<div class="px-2 text-xs font-bold">Inflows:</div>
						{#each activeNode.linksIn as linkInIdx, idx (idx)}
							{#if links[linkInIdx].value}
								<div class="flex justify-between px-2 text-xs text-nowrap">
									<div class="me-1 flex items-center">
										<svg class="me-1" width="12" height="12">
											<rect width="12" height="12" fill={links[linkInIdx].source.color} />
										</svg>
										<span>{links[linkInIdx].source.label}:</span>
									</div>
									<div>
										{links[linkInIdx].value.toFixed(3)}
										{links[linkInIdx].unit}
									</div>
								</div>
							{/if}
						{/each}
						{#if activeNode.showTotal && activeNode.linksIn.length > 1}
							<div class="flex justify-between px-2 pt-1 text-xs text-nowrap">
								<strong>Total:</strong>
								<div>
									{sum(activeNode.linksIn.map((linkIdx) => links[linkIdx]?.value || 0)).toFixed(3)}
									{activeNode.unit}
								</div>
							</div>
						{/if}
					</div>
				{/if}
				{#if activeNode.linksOut.length > 0}
					<div class="mt-1 px-2 text-sm font-bold">Outflows:</div>
					{#each activeNode.linksOut as linkOutIdx, idx (idx)}
						{#if links[linkOutIdx].value}
							<div class="flex justify-between px-2 text-xs text-nowrap">
								<div class="me-1 flex items-center">
									<svg class="me-1" width="12" height="12">
										<rect width="12" height="12" fill={links[linkOutIdx].target.color} />
									</svg>
									<span>{links[linkOutIdx].target.label}:</span>
								</div>
								<div>
									{links[linkOutIdx].value.toFixed(3)}
									{links[linkOutIdx].unit}
								</div>
							</div>
						{/if}
					{/each}
					{#if activeNode.showTotal && activeNode.linksOut.length > 1}
						<div class="flex justify-between px-2 pt-1 text-xs text-nowrap">
							<strong>Total:</strong>
							<div>
								{sum(activeNode.linksOut.map((linkIdx) => links[linkIdx]?.value || 0)).toFixed(3)}
								{activeNode.unit}
							</div>
						</div>
					{/if}
				{/if}
				{#if clickHint}
					<div
						class="mt-1 border-t border-gray-400 px-2 pt-1 text-xs text-gray-600 italic dark:text-gray-400"
					>
						{clickHint}
					</div>
				{/if}
			</Tooltip>
		{/if}
		{#if contextMenuOpen}
			<ContextMenu x={contextMenuX} y={contextMenuY} items={contextMenuItems} />
		{/if}
	</div>
</ContentBox>

<style>
	.node {
		cursor: row-resize;
	}
</style>
