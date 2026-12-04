import type { LegendItem } from '$components/SankeyDiagram.svelte';
import { nextColor, resetColorState } from '$lib/colors';
import type Entries from '$lib/entries';
import type { ActivatedSolution, Entry, PartialSankeyLink, Row, SankeyNode } from '$lib/types';
import { getTransportEdges } from '$lib/utils';

export type Component =
	| 'conversionInput'
	| 'conversionOutput'
	| 'storageCharge'
	| 'storageDischarge'
	| 'import'
	| 'export'
	| 'demand'
	| 'shedDemand'
	| 'storageInflow'
	| 'storageSpillage'
	| 'transport'
	| 'transportLoss';

export interface Selection {
	solution: ActivatedSolution | null;
	carriers: string[];
	nodes: string[];
	year: number;
	transportByNode: boolean;
	/** Hide flows smaller than this share (in percent) of the total flow of their carrier */
	minFlowShare: number;
	/** Show technologies as narrow junctions and merge technologies with identical carriers */
	carrierView: boolean;
}

export type Group =
	| 'carrier'
	| 'conversionTech'
	| 'storageTech'
	| 'inflow'
	| 'spillage'
	| 'import'
	| 'export'
	| 'shedDemand'
	| 'demand'
	| 'transportIn'
	| 'transportOut';

const EMPTY = { nodes: [], links: [], legend: [] };
const GREY = 'rgb(180,180,180)';
/** Carriers are wider than technologies to distinguish them */
const CARRIER_WIDTH_FACTOR = 2;
/** Technologies are drawn in the color of their reference carrier, but transparent */
const TECHNOLOGY_OPACITY = 0.45;
/** Width of technologies in the carrier view, where they are only junctions between carriers */
const JUNCTION_WIDTH_FACTOR = 0.1;

interface Context {
	data: Record<Component, Entries>;
	solution: ActivatedSolution;
	selection: Selection;
	units: Row[];
	carriers: string[];
	indexOfYear: number;
}

function getReferenceCarrier(solution: ActivatedSolution, technology: string): string {
	return solution.detail.reference_carrier[technology] || '';
}

function getUnit(units: Row[], carrier: string): string {
	const unitRow = units.find((row) => row['carrier'] === carrier) || {};
	return unitRow[0] || unitRow.units || '';
}

function createContext(
	selection: Selection,
	data: Record<Component, Entries | null>,
	units: Row[],
	carriers: string[],
	years: number[]
): Context | null {
	if (!selection.solution || Object.values(data).some((componentData) => componentData === null)) {
		return null;
	}

	const indexOfYear = years.indexOf(selection.year);
	if (indexOfYear === -1) return null;

	return {
		data: data as Record<Component, Entries>,
		solution: selection.solution,
		selection,
		units,
		carriers,
		indexOfYear
	};
}

function newNode(
	id: string,
	label: string,
	color: string,
	unit: string,
	unitSuffix: boolean = false,
	stickTo: 'left' | 'right' | null = null,
	showTotal: boolean = true,
	style: Partial<SankeyNode> = {}
): Partial<SankeyNode> {
	return {
		id,
		label,
		color,
		unit,
		unitSuffix,
		stickTo,
		showTotal,
		...style
	};
}

function buildNodes(ctx: Context): {
	nodesByGroup: Record<Group, Partial<SankeyNode>[]>;
	legend: LegendItem[];
} {
	const { solution, selection, units, carriers } = ctx;
	const storageTechs = solution.detail.system.set_storage_technologies || [];
	const conversionTechs = solution.detail.system.set_conversion_technologies || [];
	const transportTechs = solution.detail.system.set_transport_technologies || [];

	// Colors are assigned to all carriers, so that they don't change with the selection
	resetColorState();
	const carrierColors = new Map(carriers.map((carrier) => [carrier, nextColor(carrier)]));
	const legend: LegendItem[] = carriers.map((carrier) => ({
		carrier,
		color: carrierColors.get(carrier)!,
		active: selection.carriers.includes(carrier)
	}));
	const referenceCarriers = solution.detail.reference_carrier;

	// Technologies are drawn in the color of their reference carrier
	const technologyStyle = (tech: string, isJunction: boolean): Partial<SankeyNode> => ({
		color: carrierColors.get(referenceCarriers[tech]) ?? GREY,
		opacity: TECHNOLOGY_OPACITY,
		widthFactor: isJunction ? JUNCTION_WIDTH_FACTOR : 1,
		showLabel: !isJunction,
		focusOnHover: false
	});

	// Carrier nodes
	const carrierNodes = carriers
		.filter((carrier) => selection.carriers.includes(carrier))
		.map((carrier) =>
			newNode(
				carrier,
				carrier,
				carrierColors.get(carrier)!,
				getUnit(units, carrier),
				true,
				null,
				true,
				{
					widthFactor: CARRIER_WIDTH_FACTOR,
					prominentLabel: true
				}
			)
		);

	// Conversion technology nodes
	const conversionTechNodes = conversionTechs.map((tech) => {
		const unit = getUnit(units, referenceCarriers[tech]);
		const style = technologyStyle(tech, selection.carrierView);
		return newNode(tech, tech, GREY, unit, false, null, false, style);
	});

	// Storage technology nodes, stacked below their reference carrier
	const storageTechNodes = storageTechs.map((tech) => {
		const unit = getUnit(units, referenceCarriers[tech]);
		const referenceCarrier = referenceCarriers[tech];
		const style = technologyStyle(tech, selection.carrierView);
		return newNode(tech, tech, GREY, unit, false, null, false, {
			...style,
			stackBelow: referenceCarrier ? { id: referenceCarrier, label: referenceCarrier } : null
		});
	});

	// Inflow and spillage nodes for storage technologies, placed beside the storage. Storages are
	// drawn reversed (charged on the right, discharged on the left), so the inflow is on the right.
	const inflowNodes = storageTechs.map((tech) => {
		const unit = getUnit(units, referenceCarriers[tech]);
		return newNode(tech, tech + '_inflow', GREY, unit, false, null, true, {
			...technologyStyle(tech, false),
			attachTo: { id: tech, label: tech, side: 'right' }
		});
	});
	const spillageNodes = storageTechs.map((tech) => {
		const unit = getUnit(units, referenceCarriers[tech]);
		return newNode(tech, `${tech}_spillage`, GREY, unit, false, null, false, {
			...technologyStyle(tech, false),
			attachTo: { id: tech, label: tech, side: 'left' }
		});
	});

	// Import and export nodes
	let currentColor = nextColor();
	const importNodes = carriers.map((carrier) =>
		newNode(carrier, carrier + ' import', currentColor, getUnit(units, carrier), true, 'left')
	);
	currentColor = nextColor();
	const exportNodes = carriers.map((carrier) =>
		newNode(carrier, carrier + ' export', currentColor, getUnit(units, carrier), true, 'right')
	);

	// Demand nodes
	currentColor = nextColor();
	const shedDemandNodes = carriers.map((carrier) =>
		newNode(carrier, carrier + ' shed demand', currentColor, getUnit(units, carrier))
	);
	currentColor = nextColor();
	const demandNodes = carriers.map((carrier) =>
		newNode(carrier, carrier + ' demand', currentColor, getUnit(units, carrier), true, 'right')
	);

	// Transport nodes
	currentColor = nextColor();
	const transportInNodes = transportTechs.flatMap((tech) => {
		const unit = getUnit(units, referenceCarriers[tech]);
		if (selection.transportByNode) {
			return solution.detail.system.set_nodes.map((node) => {
				const label = `${tech} transport in from ${node}`;
				return newNode(`${tech}_${node}`, label, currentColor, unit, false, null, false, {
					focusOnHover: false
				});
			});
		} else {
			return [
				newNode(tech, `${tech} transport in`, currentColor, unit, false, null, false, {
					focusOnHover: false
				})
			];
		}
	});
	const transportOutNodes = transportTechs.flatMap((tech) => {
		const unit = getUnit(units, referenceCarriers[tech]);
		if (selection.transportByNode) {
			return solution.detail.system.set_nodes.map((node) => {
				const label = `${tech} transport out to ${node}`;
				return newNode(`${tech}_${node}`, label, currentColor, unit, false, null, false, {
					focusOnHover: false
				});
			});
		} else {
			return [
				newNode(tech, `${tech} transport out`, currentColor, unit, false, null, false, {
					focusOnHover: false
				})
			];
		}
	});

	return {
		nodesByGroup: {
			carrier: carrierNodes,
			conversionTech: conversionTechNodes,
			storageTech: storageTechNodes,
			inflow: inflowNodes,
			spillage: spillageNodes,
			import: importNodes,
			export: exportNodes,
			shedDemand: shedDemandNodes,
			demand: demandNodes,
			transportIn: transportInNodes,
			transportOut: transportOutNodes
		},
		legend
	};
}

function appendNewLink(
	links: PartialSankeyLink[],
	sourceNodes: Partial<SankeyNode>[],
	sourceId: string,
	targetNodes: Partial<SankeyNode>[],
	targetId: string,
	indexOfYear: number,
	nodes: Record<Group, Partial<SankeyNode>[]>,
	units: Row[],
	subtract = 0
): (entry: Entry) => void {
	return (entry: Entry) => {
		let value = entry.data[indexOfYear] - subtract;
		if (Math.abs(value) < 5e-4) {
			value = 0;
		}

		const sourceNode = sourceNodes.find((node) => node.id === entry.index[sourceId]);
		const targetNode = targetNodes.find((node) => node.id === entry.index[targetId]);
		if (!sourceNode || !targetNode) {
			console.warn(
				'Missing source or target node',
				{ sourceNodes, targetNodes },
				{ sourceNode, targetNode },
				{ sourceId, targetId },
				entry.index
			);
			return;
		}

		let color = GREY;
		const carrierNode = nodes.carrier.find((node) => node.id === entry.index.carrier);
		if (carrierNode) {
			color = carrierNode.color || GREY;
		}

		links.push({
			source: sourceNode,
			target: targetNode,
			value,
			color,
			unit: getUnit(units, entry.index.carrier),
			carrier: entry.index.carrier
		});
	};
}

function addLinks(
	ctx: Context,
	links: PartialSankeyLink[],
	nodes: Record<Group, Partial<SankeyNode>[]>
) {
	const { data, solution, selection, units, indexOfYear } = ctx;

	const technology = solution.detail.system.set_technologies.filter((technology) => {
		const inputCarriers = solution.detail.carriers_input[technology] || [];
		const outputCarriers = solution.detail.carriers_output[technology] || [];
		const referenceCarrier = solution.detail.reference_carrier[technology];
		return (
			[...inputCarriers, ...outputCarriers].some((c) => selection.carriers.includes(c)) ||
			(referenceCarrier && selection.carriers.includes(referenceCarrier))
		);
	});
	const filterCriteria = {
		carrier: selection.carriers,
		node: selection.nodes,
		technology
	};

	function addCarrierToEntry(entry: Entry): void {
		const referenceCarrier = getReferenceCarrier(solution, entry.index.technology);
		if (!referenceCarrier) return;
		entry.index.carrier = referenceCarrier;
	}

	function _link(
		sourceNodes: Partial<SankeyNode>[],
		sourceId: string,
		targetNodes: Partial<SankeyNode>[],
		targetId: string,
		subtract = 0
	) {
		return (entry: Entry) => {
			appendNewLink(
				links,
				sourceNodes,
				sourceId,
				targetNodes,
				targetId,
				indexOfYear,
				nodes,
				units,
				subtract
			)(entry);
		};
	}

	// conversion input: carrier -> conversion tech
	data.conversionInput
		.filterByCriteria(filterCriteria)
		.groupBy(['technology', 'carrier'])
		.forEach(_link(nodes.carrier, 'carrier', nodes.conversionTech, 'technology'));
	// conversion output: conversion tech -> carrier
	data.conversionOutput
		.filterByCriteria(filterCriteria)
		.groupBy(['technology', 'carrier'])
		.forEach(_link(nodes.conversionTech, 'technology', nodes.carrier, 'carrier'));

	// storage charge: carrier -> storage tech
	data.storageCharge
		.filterByCriteria(filterCriteria)
		.groupBy(['technology'])
		.forEach((entry) => {
			const referenceCarrier = getReferenceCarrier(solution, entry.index.technology);
			if (!referenceCarrier) return;
			entry.index.carrier = referenceCarrier;
		})
		.forEach(_link(nodes.carrier, 'carrier', nodes.storageTech, 'technology'));
	// storage discharge: storage tech -> carrier
	data.storageDischarge
		.filterByCriteria(filterCriteria)
		.groupBy(['technology'])
		.forEach(addCarrierToEntry)
		.forEach(_link(nodes.storageTech, 'technology', nodes.carrier, 'carrier'));

	// storage inflow: inflow -> storage tech
	data.storageInflow
		.filterByCriteria(filterCriteria)
		.groupBy(['technology'])
		.forEach(addCarrierToEntry)
		.forEach(_link(nodes.inflow, 'technology', nodes.storageTech, 'technology'));
	// storage spillage: storage tech -> spillage
	data.storageSpillage
		.filterByCriteria(filterCriteria)
		.groupBy(['technology'])
		.forEach(addCarrierToEntry)
		.forEach(_link(nodes.storageTech, 'technology', nodes.spillage, 'technology'));

	// import: import -> carrier
	data.import
		.filterByCriteria(filterCriteria)
		.groupBy(['carrier'])
		.forEach(_link(nodes.import, 'carrier', nodes.carrier, 'carrier'));
	// export: carrier -> export
	data.export
		.filterByCriteria(filterCriteria)
		.groupBy(['carrier'])
		.forEach(_link(nodes.carrier, 'carrier', nodes.export, 'carrier'));

	// shed demand: shed demand -> demand
	const aggregatedShedDemand = data.shedDemand
		.filterByCriteria(filterCriteria)
		.groupBy(['carrier']);
	aggregatedShedDemand.forEach(_link(nodes.shedDemand, 'carrier', nodes.demand, 'carrier'));
	// demand minus shed demand: carrier -> demand
	data.demand
		.filterByCriteria(filterCriteria)
		.groupBy(['carrier'])
		.forEach((entry) => {
			const shedEntry = aggregatedShedDemand.find((e) => e.index.carrier === entry.index.carrier);
			const shedValue = shedEntry ? shedEntry.data[indexOfYear] : 0;
			_link(nodes.carrier, 'carrier', nodes.demand, 'carrier', shedValue)(entry);
		});

	// transport in = transport - transport loss: transport in -> carrier:
	const transportInEdges = getTransportEdges(solution.detail.edges, selection.nodes, true);
	const aggregatedTransportIn = data.transportLoss
		.filterByCriteria({
			...filterCriteria,
			edge: transportInEdges
		})
		.mapIndex((index) => {
			return {
				id: selection.transportByNode
					? `${index.technology}_${index.edge.split('-')[0]}`
					: index.technology
			};
		})
		.groupBy(selection.transportByNode ? ['technology', 'node'] : ['technology']);
	data.transport
		.filterByCriteria({
			...filterCriteria,
			edge: transportInEdges
		})
		.mapIndex((index) => {
			return {
				id: selection.transportByNode
					? `${index.technology}_${index.edge.split('-')[0]}`
					: index.technology,
				technology: index.technology
			};
		})
		.groupBy(['id', 'technology'])
		.forEach(addCarrierToEntry)
		.forEach((entry) => {
			const lossEntry = aggregatedTransportIn.find((e) => e.index.id === entry.index.id);
			const lossValue = lossEntry ? lossEntry.data[indexOfYear] : 0;
			_link(nodes.transportIn, 'id', nodes.carrier, 'carrier', lossValue)(entry);
		});
	// transport out = transport: carrier -> transport out
	data.transport
		.filterByCriteria({
			...filterCriteria,
			edge: getTransportEdges(solution.detail.edges, selection.nodes, false)
		})
		.mapIndex((index) => {
			return {
				id: selection.transportByNode
					? `${index.technology}_${index.edge.split('-')[1]}`
					: index.technology,
				technology: index.technology
			};
		})
		.groupBy(['id', 'technology'])
		.forEach(addCarrierToEntry)
		.forEach(_link(nodes.carrier, 'carrier', nodes.transportOut, 'id'));
}

export function computeSankeyData(
	selection: Selection,
	data: Record<Component, Entries | null>,
	units: Row[],
	carriers: string[],
	years: number[]
): { nodes: Partial<SankeyNode>[]; links: PartialSankeyLink[]; legend: LegendItem[] } {
	const ctx = createContext(selection, data, units, carriers, years);
	if (!ctx) {
		return EMPTY;
	}

	// Stage 1: Define nodes
	const { nodesByGroup: nodes, legend } = buildNodes(ctx);

	// Stage 2: Define links
	const links: PartialSankeyLink[] = [];
	addLinks(ctx, links, nodes);

	let sankeyNodes = Object.values(nodes).flatMap((group) => group);
	let sankeyLinks = links;

	// Stage 3: Simplify the diagram
	if (selection.minFlowShare > 0) {
		sankeyLinks = filterSmallFlows(sankeyLinks, nodes.carrier, selection.minFlowShare / 100);
	}
	if (selection.carrierView) {
		[sankeyNodes, sankeyLinks] = mergeParallelNodes(sankeyNodes, sankeyLinks, nodes.conversionTech);
		[sankeyNodes, sankeyLinks] = mergeParallelNodes(sankeyNodes, sankeyLinks, nodes.storageTech);
	}

	return { nodes: sankeyNodes, links: sankeyLinks, legend };
}

/**
 * Remove flows that are smaller than the given share of the total flow of their carrier.
 * The total flow of a carrier is the larger of its total inflow and total outflow. Since each flow
 * is compared with the total of its own carrier, carriers with different units are treated alike.
 * @param links All flows of the diagram.
 * @param carrierNodes The carrier nodes of the diagram.
 * @param minShare The minimum share (between 0 and 1) of a flow to be shown.
 */
function filterSmallFlows(
	links: PartialSankeyLink[],
	carrierNodes: Partial<SankeyNode>[],
	minShare: number
): PartialSankeyLink[] {
	const totals = new Map<string, number>();
	carrierNodes.forEach((node) => {
		const inflow = sum(links.filter((link) => link.target === node).map((link) => link.value));
		const outflow = sum(links.filter((link) => link.source === node).map((link) => link.value));
		totals.set(node.id!, Math.max(inflow, outflow));
	});
	return links.filter((link) => {
		const total = link.carrier !== undefined ? totals.get(link.carrier) : undefined;
		return total === undefined || link.value >= minShare * total;
	});
}

/**
 * Merge nodes that are connected to exactly the same carriers, e.g. several technologies that
 * all convert electricity to heat. The merged node is labeled with the labels of all merged nodes,
 * and parallel flows are summed up. Since only flows of the same carrier are summed up, the units
 * stay consistent.
 * @param nodes All nodes of the diagram.
 * @param links All flows of the diagram.
 * @param candidates The nodes that may be merged with each other.
 */
function mergeParallelNodes(
	nodes: Partial<SankeyNode>[],
	links: PartialSankeyLink[],
	candidates: Partial<SankeyNode>[]
): [Partial<SankeyNode>[], PartialSankeyLink[]] {
	// Group the candidates by the carriers of their inflows and outflows
	const groups = new Map<string, Partial<SankeyNode>[]>();
	candidates.forEach((node) => {
		const carriersOf = (flows: PartialSankeyLink[]) =>
			[...new Set(flows.map((link) => link.carrier ?? link.color))].sort().join(',');
		const inflows = links.filter((link) => link.target === node);
		const outflows = links.filter((link) => link.source === node);
		if (inflows.length + outflows.length === 0) return;
		const signature = `${carriersOf(inflows)} -> ${carriersOf(outflows)}`;
		if (!groups.has(signature)) groups.set(signature, []);
		groups.get(signature)!.push(node);
	});

	const replacement = new Map<Partial<SankeyNode>, Partial<SankeyNode>>();
	const firstMembers = new Set<Partial<SankeyNode>>();
	groups.forEach((members, signature) => {
		if (members.length < 2) return;
		const merged = {
			...members[0],
			id: `merged: ${signature}`,
			label: members.map((member) => member.label).join(', ')
		};
		members.forEach((member) => replacement.set(member, merged));
		firstMembers.add(members[0]);
	});
	if (replacement.size === 0) return [nodes, links];

	// Nodes attached to merged nodes (e.g. the inflows of merged storages) are merged as well, if
	// they are named alike (e.g. "<storage>_inflow")
	const attachedGroups = new Map<string, Partial<SankeyNode>>();
	nodes.forEach((node) => {
		const ref = node.attachTo;
		if (!ref) return;
		const anchor = nodes.find((n) => n.id === ref.id && n.label === ref.label);
		const merged = anchor && replacement.get(anchor);
		if (!anchor || !merged) return;
		const label = node.label ?? '';
		const suffix = label.startsWith(anchor.label ?? '')
			? label.slice((anchor.label ?? '').length)
			: ` ${label}`;
		const key = `${merged.id}|${ref.side}|${suffix}`;
		if (!attachedGroups.has(key)) {
			attachedGroups.set(key, {
				...node,
				id: `${merged.id}${suffix}`,
				label: `${merged.label}${suffix}`,
				attachTo: { id: merged.id!, label: merged.label!, side: ref.side }
			});
			firstMembers.add(node);
		}
		replacement.set(node, attachedGroups.get(key)!);
	});

	// Keep the merged node at the position of its first member
	const mergedNodes = nodes.flatMap((node) => {
		const merged = replacement.get(node);
		if (!merged) return [node];
		return firstMembers.has(node) ? [merged] : [];
	});

	// Redirect the flows to the merged nodes and sum up parallel flows of the same carrier
	const mergedLinks = new Map<string, PartialSankeyLink>();
	const nodeIndex = new Map(mergedNodes.map((node, i) => [node, i]));
	links.forEach((link) => {
		const source = replacement.get(link.source) ?? link.source;
		const target = replacement.get(link.target) ?? link.target;
		const key = `${nodeIndex.get(source)}|${nodeIndex.get(target)}|${link.carrier}|${link.color}`;
		const existing = mergedLinks.get(key);
		if (existing) {
			existing.value += link.value;
		} else {
			mergedLinks.set(key, { ...link, source, target });
		}
	});
	return [mergedNodes, [...mergedLinks.values()]];
}

function sum(values: number[]): number {
	return values.reduce((total, value) => total + value, 0);
}
