<script lang="ts">
	import { untrack } from 'svelte';

	import MultiSelect from '$components/forms/MultiSelect.svelte';
	import FilterSection from '$components/FilterSection.svelte';
	import SankeyDiagram, { type LegendItem } from '$components/SankeyDiagram.svelte';
	import SolutionFilter from '$components/solutions/SolutionFilter.svelte';
	import DiagramPage from '$components/DiagramPage.svelte';
	import Button from '$components/Button.svelte';
	import Spinner from '$components/Spinner.svelte';
	import ErrorMessage from '$components/ErrorMessage.svelte';
	import Slider from '$components/forms/Slider.svelte';

	import Entries from '$lib/entries';
	import { fetchTotal } from '$lib/temple';
	import type { Row, SankeyNode, PartialSankeyLink, RawSankeyNode } from '$lib/types';
	import { addParametersToPath, QUERY_PARAM_KEYS, useURLParams } from '$lib/queryParams.svelte';
	import { generateSolutionSuffix } from '$lib/compareSolutions.svelte';
	import ToggleButton from '$components/forms/ToggleButton.svelte';
	import { computeSankeyData, type Component, type Selection } from './processData';

	useURLParams();

	let years: number[] = $state([]);
	let solutionLoading: boolean = $state(false);
	let fetching: boolean = $state(false);

	// Selections
	let selection: Selection = $state({
		solution: null,
		carriers: [],
		nodes: [],
		year: 0,
		transportByNode: false,
		minFlowShare: 0,
		carrierView: false
	});

	let data: Record<Component, Entries | null> = $state.raw({
		conversionInput: null,
		conversionOutput: null,
		storageCharge: null,
		storageDischarge: null,
		import: null,
		export: null,
		demand: null,
		shedDemand: null,
		storageInflow: null,
		storageSpillage: null,
		transport: null,
		transportLoss: null
	});
	let units: Row[] = $state([]);

	let sankeyNodes: Partial<SankeyNode>[] = $state([]);
	let sankeyLinks: PartialSankeyLink[] = $state([]);

	let carriers: string[] = $state([]);
	let nodes: string[] = $state([]);

	let legendItems: LegendItem[] = $state([]);

	let diagram = $state<SankeyDiagram>();

	$effect(() => {
		selection.carriers;
		selection.nodes;
		selection.year;
		selection.transportByNode;
		selection.minFlowShare;
		selection.carrierView;
		untrack(updateSankeyData);
	});

	/** What clicking a shown carrier does, depending on which carriers are shown */
	function carrierClickAction(): 'focus' | 'remove' | 'reset' {
		if (selection.carriers.length <= 1) return 'reset';
		if (carriers.every((carrier) => selection.carriers.includes(carrier))) return 'focus';
		return 'remove';
	}

	/**
	 * Clicking a carrier while all carriers are shown shows only this carrier. While only some
	 * carriers are shown, it removes the carrier, and clicking the last carrier shows all carriers
	 * again.
	 */
	function clickCarrier(carrier: string) {
		const action = carrierClickAction();
		if (action === 'reset') {
			selection.carriers = [...carriers];
		} else if (action === 'focus') {
			selection.carriers = [carrier];
		} else {
			selection.carriers = selection.carriers.filter((c) => c !== carrier);
		}
	}

	/**
	 * Clicking a carrier focuses, removes or resets carriers (see `clickCarrier`). Clicking a
	 * technology adds all its carriers that are not shown yet, together with their technologies.
	 */
	function onNodeClick(node: RawSankeyNode) {
		if (carriers.includes(node.label)) {
			clickCarrier(node.label);
		} else {
			addCarriers(getTechnologyCarriers(node));
		}
	}

	/** Hint shown in the tooltip of a node, telling what clicking it does */
	function getNodeClickHint(node: RawSankeyNode): string | null {
		if (carriers.includes(node.label)) {
			return {
				focus: 'Click to show only this carrier',
				remove: 'Click to remove this carrier',
				reset: 'Click to show all carriers'
			}[carrierClickAction()];
		}
		const missing = [...new Set(getTechnologyCarriers(node))].filter(
			(carrier) => carriers.includes(carrier) && !selection.carriers.includes(carrier)
		);
		return missing.length ? `Click to add ${missing.join(', ')}` : null;
	}

	/**
	 * The input, output and reference carriers of the technologies of a node. In the carrier view,
	 * a node can stand for several merged technologies, whose labels are joined by ", ".
	 */
	function getTechnologyCarriers(node: RawSankeyNode): string[] {
		const detail = selection.solution?.detail;
		if (!detail) return [];
		const technologies = node.label
			.split(', ')
			.filter((tech) => detail.system.set_technologies.includes(tech));
		return technologies.flatMap((tech) => [
			...(detail.carriers_input[tech] ?? []),
			...(detail.carriers_output[tech] ?? []),
			...(detail.reference_carrier[tech] ? [detail.reference_carrier[tech]] : [])
		]);
	}

	/** Add carriers that are not shown yet, keeping the order of all carriers. */
	function addCarriers(added: string[]) {
		if (added.every((carrier) => selection.carriers.includes(carrier))) return;
		selection.carriers = carriers.filter(
			(carrier) => added.includes(carrier) || selection.carriers.includes(carrier)
		);
	}

	function onLegendClick(item: LegendItem) {
		addCarriers([item.carrier]);
	}

	function getContextMenuItems(node: RawSankeyNode) {
		if (!selection.solution || !selection.year || !carriers.includes(node.label)) return [];
		// The nodal energy balance shows a single node: pass it on if only one node is shown.
		const singleNode = selection.nodes.length === 1 ? selection.nodes[0] : null;
		return [
			{
				label: `Go to The Transition Pathway - Production (year: ${selection.year}, carrier: ${node.label})`,
				href: addParametersToPath('/explorer/transition/production/', {
					[QUERY_PARAM_KEYS.solutions]: selection.solution.solution_name,
					[QUERY_PARAM_KEYS.scenarios]: selection.solution.scenario_name,
					[QUERY_PARAM_KEYS.carrier]: node.label,
					[QUERY_PARAM_KEYS.activeSolution]: generateSolutionSuffix(selection.solution),
					[QUERY_PARAM_KEYS.activeYear]: selection.year.toString()
				})
			},
			{
				label:
					`Go to The Energy Balance - Nodal (year: ${selection.year}, carrier: ${node.label}` +
					(singleNode ? `, node: ${singleNode})` : ')'),
				href: addParametersToPath('/explorer/energy_balance/nodal/', {
					[QUERY_PARAM_KEYS.solution]: selection.solution.solution_name,
					[QUERY_PARAM_KEYS.scenario]: selection.solution.scenario_name,
					[QUERY_PARAM_KEYS.carrier]: node.label,
					[QUERY_PARAM_KEYS.year]: selection.year.toString(),
					[QUERY_PARAM_KEYS.node]: singleNode
				})
			},
			{
				label: `Go to The Map - Production (year: ${selection.year}, carrier: ${node.label})`,
				href: addParametersToPath('/explorer/map/production/', {
					[QUERY_PARAM_KEYS.solution]: selection.solution.solution_name,
					[QUERY_PARAM_KEYS.scenario]: selection.solution.scenario_name,
					[QUERY_PARAM_KEYS.carrier]: node.label,
					[QUERY_PARAM_KEYS.year]: selection.year.toString()
				})
			}
		];
	}

	function solutionChanged() {
		fetchData();
	}

	//#region Data fetching and processing

	async function fetchData() {
		if (!selection.solution) {
			return;
		}

		fetching = true;

		let { unit, ...response } = await fetchTotal(
			selection.solution.solution_name,
			[
				'flow_conversion_input',
				'flow_conversion_output',
				'flow_storage_charge',
				'flow_storage_discharge',
				'flow_import',
				'flow_export',
				'demand',
				'shed_demand',
				'flow_storage_inflow',
				'flow_storage_spillage',
				'flow_transport',
				'flow_transport_loss'
			],
			selection.solution.scenario_name,
			'',
			'demand'
		);

		data = Object.fromEntries(
			[
				['flow_conversion_input', 'conversionInput'],
				['flow_conversion_output', 'conversionOutput'],
				['flow_storage_charge', 'storageCharge'],
				['flow_storage_discharge', 'storageDischarge'],
				['flow_import', 'import'],
				['flow_export', 'export'],
				['demand', 'demand'],
				['shed_demand', 'shedDemand'],
				['flow_storage_inflow', 'storageInflow'],
				['flow_storage_spillage', 'storageSpillage'],
				['flow_transport', 'transport'],
				['flow_transport_loss', 'transportLoss']
			].map(([key, stateKey]) => {
				return [
					stateKey,
					Entries.fromRows(response[key as keyof typeof response]?.data ?? [])
				] as const;
			})
		) as Record<Component, Entries>;
		units = unit?.data || [];

		fetching = false;
		updateSankeyData();
	}

	function updateSankeyData() {
		const { nodes, links, legend } = computeSankeyData(selection, data, units, carriers, years);
		sankeyNodes = nodes;
		sankeyLinks = links;
		legendItems = legend;
	}

	//#endregion
</script>

{#snippet legendHelp()}
	<div class="text-sm">
		<p class="font-bold">Legend</p>
		<ul class="list-disc ps-5">
			<li>Click on a carrier to zoom to it in the diagram.</li>
			<li>Click on a struck-through carrier to add it.</li>
		</ul>
		<p class="mt-2 font-bold">Diagram</p>
		<ul class="list-disc ps-5">
			<li>Click on a carrier to show only this carrier.</li>
			<li>Click on a technology to add its other carriers.</li>
			<li>
				While only some carriers are shown, click on a carrier to remove it. Click on the last
				carrier to show all carriers again.
			</li>
			<li>Hover over a node to see its flows and what clicking it does.</li>
		</ul>
	</div>
{/snippet}

<DiagramPage
	pageTitle="The Energy System"
	subtitle="Sankey diagram of energy flows"
	sidebarOnly={!selection.solution ||
		selection.carriers.length === 0 ||
		selection.nodes.length === 0}
>
	{#snippet filters()}
		<FilterSection title="Solution Selection">
			<SolutionFilter
				bind:years
				bind:selectedSolution={selection.solution}
				bind:carriers
				bind:nodes
				bind:loading={solutionLoading}
				solutionSelected={solutionChanged}
				disabled={fetching || solutionLoading}
			/>
		</FilterSection>
		{#if selection.solution != null}
			<FilterSection title="Carrier Selection">
				<MultiSelect
					bind:value={selection.carriers}
					options={carriers}
					label="Carriers"
					placeholder="Select carriers"
					error={selection.carriers.length === 0 ? 'Please select at least one carrier' : undefined}
					urlParam={QUERY_PARAM_KEYS.carriers}
				></MultiSelect>
			</FilterSection>
			<FilterSection title="Data Selection">
				<Slider
					bind:value={selection.year}
					min={years[0]}
					max={years[years.length - 1]}
					step={selection.solution.detail.system.interval_between_years}
					label="Year"
					urlParam={QUERY_PARAM_KEYS.year}
				></Slider>
				<MultiSelect
					bind:value={selection.nodes}
					options={nodes}
					label="Nodes"
					placeholder="Select nodes"
					error={selection.nodes.length === 0 ? 'Please select at least one node' : undefined}
					urlParam={QUERY_PARAM_KEYS.nodes}
				></MultiSelect>
				<ToggleButton
					bind:value={selection.transportByNode}
					label="Separate transport flows by node"
					disabled={fetching || solutionLoading}
				>
					{#snippet helpText()}
						Choose whether to display transport flows separately for each node or aggregated into a
						single flow.
					{/snippet}
				</ToggleButton>
			</FilterSection>
			<FilterSection title="Display">
				<Slider
					bind:value={selection.minFlowShare}
					min={0}
					max={10}
					step={0.5}
					label="Hide flows below (% of carrier total)"
				>
					{#snippet helpText()}
						Hide flows that are smaller than this share of the total flow of their carrier. The
						total flow of a carrier is the larger of its total inflow and outflow, so carriers with
						different units are treated alike.
					{/snippet}
				</Slider>
				<ToggleButton
					bind:value={selection.carrierView}
					label="Carrier view"
					disabled={fetching || solutionLoading}
				>
					{#snippet helpText()}
						Merge technologies that convert the same carriers into each other. Hover a junction to
						see its technologies.
					{/snippet}
				</ToggleButton>
			</FilterSection>
		{/if}
	{/snippet}

	{#snippet buttons()}
		{#if diagram}
			<div class="flex h-full items-end justify-end gap-4">
				<Button onclick={diagram?.resetZoom}>
					<i class="bi bi-house me-2"></i>
					<div>Reset zoom</div>
				</Button>
				<Button onclick={diagram?.toggleShowStructureOnly}>
					<i class="bi bi-diagram-3 me-2"></i>
					<div>Show only structure: {diagram?.getShowStructureOnly() ? 'On' : 'Off'}</div>
				</Button>
				<Button onclick={diagram?.downloadSVG}>
					<i class="bi bi-download me-2"></i>
					<div>Download SVG</div>
				</Button>
			</div>
		{/if}
	{/snippet}

	{#snippet mainContent()}
		{#if solutionLoading || fetching}
			<Spinner></Spinner>
		{:else if !selection.solution || selection.carriers.length === 0 || selection.nodes.length === 0}
			<!-- Main content is hidden -->
		{:else if sankeyNodes.length === 0}
			<ErrorMessage message="No data available for the selected filters"></ErrorMessage>
		{:else}
			<SankeyDiagram
				nodes={sankeyNodes}
				links={sankeyLinks}
				{legendItems}
				{getContextMenuItems}
				{onNodeClick}
				{getNodeClickHint}
				{onLegendClick}
				legendHelpText={legendHelp}
				bind:this={diagram}
			/>
		{/if}
	{/snippet}
</DiagramPage>
