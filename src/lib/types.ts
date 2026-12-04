import type { ParseResult } from 'papaparse';
import type Entries from './entries';

export interface Solution {
	id: string;
	name: string;
	folder_name: string;
	nodes: string[];
	technologies: string[];
	scenarios: string[];
}

export interface Component {
	component_name: string;
	yearly: boolean;
	aggregated_time_steps_per_year: number;
	levels: string[];
}

export interface System {
	aggregated_time_steps_per_year: number;
	clean_sub_scenarios: boolean;
	conduct_scenario_analysis: boolean;
	conduct_time_series_aggregation: boolean;
	double_capex_transport: boolean;
	enforce_selfish_behavior: boolean;
	exclude_parameters_from_TSA: boolean;
	fix_keys: string[];
	interval_between_years: number;
	knowledge_depreciation_rate: number;
	optimized_years: number;
	reference_year: number;
	run_default_scenario: number;
	set_bidirectional_transport_technologies: string[];
	set_capacity_types: string[];
	set_carriers: string[];
	set_conditioning_carriers: string[];
	set_conditioning_technologies: string[];
	set_conversion_technologies: string[];
	set_nodes: string[];
	set_retrofitting_technologies: string[];
	set_storage_technologies: string[];
	set_technologies: string[];
	set_transport_technologies: string[];
	storage_periodicity: boolean;
	total_hours_per_year: number;
	unaggregated_time_steps_per_year: number;
	use_rolling_horizon: boolean;
	years_in_rolling_horizon: number;
	coords: { [node: string]: { lon: number; lat: number } };
}

export interface ScenarioDetail {
	system: System;
	reference_carrier: Record<string, string>;
	carriers: string[];
	carriers_input: Record<string, string[]>;
	carriers_output: Record<string, string[]>;
	edges: Record<string, string>;
}

export interface SolutionDetail {
	folder_name: string;
	name: string;
	scenarios: Record<string, ScenarioDetail>;
	version: string;
	objective: string;
}

export interface ActivatedSolution {
	solution_name: string;
	scenario_name: string;
	detail: ScenarioDetail;
	version: string;
	objective: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export interface TimeSeriesResponseEntry {
	d: number[];
	t: [number, number];
	[key: string]: string | number[];
}

export type Index = Record<string, string>;

export interface Entry {
	index: Index;
	data: number[];
}

export interface Dataset {
	label: string;
	data: Record<string, number>;
	type: string;
}

export interface UnitData {
	unit: ParseResult<Row> | null;
}

export type ComponentTotal<T extends string = string> = Record<T, ParseResult<Row> | null> &
	UnitData;

export interface ComponentTimeSeries<T extends string = string> {
	unit: ParseResult<Row> | null;
	components: Record<T, Entries>;
}

export type NodalComponent =
	| 'shed_demand'
	| 'demand'
	| 'flow_conversion_output'
	| 'flow_conversion_input'
	| 'flow_export'
	| 'flow_import'
	| 'flow_storage_charge'
	| 'flow_storage_discharge'
	| 'flow_transport_in'
	| 'flow_transport_out'
	| 'constraint_nodal_energy_balance';

export type NodalData = Record<NodalComponent, Entries>;

export interface SankeyNode {
	/** Identifier for the node */
	id: string;
	/** Display label for the node */
	label: string;
	/** Color of the node */
	color: string;
	/** Value of the node that determines its height */
	value: number;
	/** Unit of the node's value */
	unit: string;
	/** Whether to display the unit suffix */
	unitSuffix: boolean;
	/** Whether to stick to left or right */
	stickTo: 'left' | 'right' | null;
	/** Whether to include the total value */
	showTotal: boolean;
	/** Width of the node relative to the default node width */
	widthFactor: number;
	/** Fill opacity of the node */
	opacity: number;
	/** Whether to show the label of the node */
	showLabel: boolean;
	/**
	 * Node to stack this node below, in the same column (e.g. a storage below its carrier).
	 * Links between the two nodes are drawn as turns at the side of the column.
	 */
	stackBelow: SankeyNodeRef | null;
	/**
	 * Node to place this node directly beside, on the given side (e.g. the inflow of a storage on
	 * its right). Only applies if all links of this node connect it to that node, and that node is
	 * stacked below another node.
	 */
	attachTo: SankeyNodeAttachment | null;
	/**
	 * Whether hovering the node highlights it and its neighbors and greys out everything else.
	 * Otherwise, hovering only highlights the node and its links.
	 */
	focusOnHover: boolean;
	/**
	 * Whether the label stays readable when zoomed out: its font grows as far as the node
	 * leaves room for it.
	 */
	prominentLabel: boolean;
	/** Incoming links to the node */
	linksIn: SankeyLink[];
	/** Outgoing links from the node */
	linksOut: SankeyLink[];
	/** Horizontal position of the node */
	x: number;
	/** Vertical position of the node */
	y: number;
	/** Height of the node */
	dy: number;
	/** Width of the node */
	width: number;
}

/** Reference to a node, which is identified by its id and label */
export interface SankeyNodeRef {
	id: string;
	label: string;
}

export interface SankeyNodeAttachment extends SankeyNodeRef {
	side: 'left' | 'right';
}

export interface PartialSankeyLink {
	source: Partial<SankeyNode>;
	target: Partial<SankeyNode>;
	value: number;
	color: string;
	unit: string;
	/** The carrier of the flow */
	carrier?: string;
}

export interface SankeyLink {
	/** The source node of the link */
	source: SankeyNode;
	/** The target node of the link */
	target: SankeyNode;
	/** The weight of the link */
	value: number;
	/** The color of the link */
	color: string;
	/** The unit of the link's value */
	unit: string;
	/** Whether this link causes a cycle in the graph (it is drawn as a loop) */
	causesCycle: boolean;
	/** The height of the link */
	dy: number;
	/** The vertical offset at the source node */
	sy: number;
	/** The vertical offset at the target node */
	ty: number;
}

export interface RawSankeyNode {
	label: string;
	color: string;
	value: number;
	unit: string;
	unitSuffix: boolean;
	showTotal: boolean;
	opacity: number;
	showLabel: boolean;
	/** Text of the label (e.g. shortened for nodes attached to another node) */
	labelText: string;
	/** Whether a label that does not fit into the node is drawn below it instead of above */
	labelBelow: boolean;
	focusOnHover: boolean;
	prominentLabel: boolean;
	x: number;
	y: number;
	dy: number;
	width: number;
	linksIn: number[];
	linksOut: number[];
}

export interface RawSankeyLink {
	source: RawSankeyNode;
	target: RawSankeyNode;
	value: number;
	color: string;
	unit: string;
	causesCycle: boolean;
	dy: number;
	sy: number;
	ty: number;
	/** SVG path of the link's center line, drawn as a stroke of width dy */
	path: string;
	/** SVG path of arrowheads showing the direction of the flow where it runs backwards */
	arrows: string;
}
