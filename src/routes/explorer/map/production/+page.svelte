<script lang="ts">
	import type { ActivatedSolution } from '$lib/types';
	import { AVAILABLE_MAPS } from '$lib/constants';
	import { fetchProductionData, type ProductionComponent } from '$lib/productionData';
	import Entries from '$lib/entries';
	import { onValueChange } from '$lib/onValueChange.svelte';
	import { addParametersToPath, QUERY_PARAM_KEYS, useURLParams } from '$lib/queryParams.svelte';

	import Dropdown from '$components/forms/Dropdown.svelte';
	import SolutionFilter from '$components/solutions/SolutionFilter.svelte';
	import MapPlot from '$components/MapPlot.svelte';
	import FilterSection from '$components/FilterSection.svelte';
	import type { MapPlotData, Pie } from '$components/MapPlot.svelte';
	import DiagramPage from '$components/DiagramPage.svelte';
	import Button from '$components/Button.svelte';
	import Spinner from '$components/Spinner.svelte';
	import ErrorMessage from '$components/ErrorMessage.svelte';
	import type { ContextMenuItem } from '$components/ContextMenu.svelte';
	import Radio from '$components/forms/Radio.svelte';
	import Slider from '$components/forms/Slider.svelte';

	import { computeLineData, computePieData, type EnergyType } from './processData';

	useURLParams();

	// ======================================
	// State variables
	// ======================================

	let plot = $state<MapPlot>();

	let productionData: Record<ProductionComponent, Entries> | null = $state(null);

	const energyTypes: EnergyType[] = ['production', 'consumption'];
	let years: number[] = $state([]);

	let selectedSolution: ActivatedSolution | null = $state(null);
	let selectedCarrier: string | null = $state(null);
	let selectedEnergyType: EnergyType = $state('production');
	let selectedYear: number = $state(0);
	let selectedMap: string | null = $state('world-3');

	let solutionLoading: boolean = $state(false);
	let fetching: boolean = $state(false);
	let units: { carrier: string; 0?: string; units?: string }[] = $state([]);
	let unit: string = $derived.by(() => {
		if (!selectedSolution || !selectedCarrier) return '';
		const entry = units.find((entry) => entry.carrier === selectedCarrier);
		return entry?.units || entry?.[0] || '';
	});

	let carriers: string[] = $derived.by(() => selectedSolution?.detail.carriers ?? []);

	// ======================================
	// Effects and functions
	// ======================================

	onValueChange(
		() => (selectedSolution?.solution_name ?? '') + (selectedSolution?.scenario_name ?? ''),
		refreshData
	);

	onValueChange(() => selectedCarrier, refreshData);

	async function refreshData() {
		await fetchData();
		plot?.resetZoom();
	}

	// ======================================
	// Context Menu
	// ======================================

	function getContextMenuItems(pie: Pie | undefined): ContextMenuItem[] {
		if (!selectedSolution || !selectedCarrier) return [];

		const items: ContextMenuItem[] = [
			{
				label: 'Go to The Transition Pathway - Production',
				href: addParametersToPath('/explorer/transition/production/', {
					[QUERY_PARAM_KEYS.solutions]: selectedSolution.solution_name,
					[QUERY_PARAM_KEYS.scenarios]: selectedSolution.scenario_name,
					[QUERY_PARAM_KEYS.carrier]: selectedCarrier
				})
			}
		];

		// The capacity map only lists carriers that are the reference carrier of a technology.
		if (Object.values(selectedSolution.detail.reference_carrier).includes(selectedCarrier)) {
			items.push({
				label: 'Go to The Map - Capacity',
				href: addParametersToPath('/explorer/map/capacity/', {
					[QUERY_PARAM_KEYS.solution]: selectedSolution.solution_name,
					[QUERY_PARAM_KEYS.scenario]: selectedSolution.scenario_name,
					[QUERY_PARAM_KEYS.carrier]: selectedCarrier,
					[QUERY_PARAM_KEYS.year]: selectedYear.toString()
				})
			});
		}

		items.push({
			label: 'Go to The Energy System',
			href:
				addParametersToPath('/explorer/energy_system/', {
					[QUERY_PARAM_KEYS.solution]: selectedSolution.solution_name,
					[QUERY_PARAM_KEYS.scenario]: selectedSolution.scenario_name,
					[QUERY_PARAM_KEYS.year]: selectedYear.toString()
				}) + `#${selectedCarrier}`
		});

		if (pie) {
			items.push({
				label: `Go to The Energy Balance - Nodal (Node: ${pie.label})`,
				href: addParametersToPath('/explorer/energy_balance/nodal/', {
					[QUERY_PARAM_KEYS.solution]: selectedSolution.solution_name,
					[QUERY_PARAM_KEYS.scenario]: selectedSolution.scenario_name,
					[QUERY_PARAM_KEYS.carrier]: selectedCarrier,
					[QUERY_PARAM_KEYS.year]: selectedYear.toString(),
					[QUERY_PARAM_KEYS.node]: pie.label
				})
			});
		}
		return items;
	}

	// ======================================
	// Fetch Data
	// ======================================

	async function fetchData() {
		if (!selectedSolution || !selectedCarrier) {
			return;
		}

		fetching = true;

		// Fetch data in parallel
		const { unit: unitResponse, ...rest } = await fetchProductionData(
			selectedSolution,
			selectedCarrier,
			'demand'
		);

		// Process and store data
		productionData = rest;
		units = (unitResponse?.data || []) as typeof units;

		fetching = false;
	}

	// ======================================
	// Process data
	// ======================================

	let [pieData, minTotal, maxTotal]: [MapPlotData | null, number, number] = $derived(
		computePieData(
			productionData,
			years,
			selectedSolution,
			selectedCarrier,
			selectedEnergyType,
			selectedYear
		)
	);

	let [lineData, minEdge, maxEdge]: [MapPlotData | null, number, number] = $derived(
		computeLineData(productionData, years, selectedSolution, selectedYear)
	);
</script>

<DiagramPage
	parentTitle="The Map"
	pageTitle="Production"
	subtitle="Map of conversion, storage, and transport capacities"
	sidebarOnly={!selectedSolution || !selectedCarrier}
>
	{#snippet filters()}
		<FilterSection title="Solution Selection">
			<SolutionFilter
				bind:years
				bind:selectedSolution
				bind:loading={solutionLoading}
				solutionSelected={refreshData}
				disabled={fetching || solutionLoading}
			/>
		</FilterSection>
		{#if !solutionLoading && selectedSolution}
			<FilterSection title="Variable Selection">
				<Dropdown
					options={carriers}
					bind:value={selectedCarrier}
					label="Carrier"
					placeholder="Select a carrier"
					error={!selectedCarrier ? 'Please select a carrier' : undefined}
					onUpdate={refreshData}
					disabled={fetching || solutionLoading}
					urlParam={QUERY_PARAM_KEYS.carrier}
					unsetIfInvalid
					newTabLinks
				></Dropdown>
				{#if selectedCarrier !== null}
					<Radio
						options={energyTypes}
						bind:value={selectedEnergyType}
						label="Energy Type"
						disabled={fetching || solutionLoading}
						urlParam={QUERY_PARAM_KEYS.energyType}
					></Radio>
				{/if}
			</FilterSection>
			{#if selectedSolution !== null && selectedCarrier !== null}
				<FilterSection title="Data Selection">
					<Slider
						bind:value={selectedYear}
						min={years[0]}
						max={years[years.length - 1]}
						step={selectedSolution.detail.system.interval_between_years}
						label="Year"
						urlParam={QUERY_PARAM_KEYS.year}
					></Slider>
					<Dropdown bind:value={selectedMap} options={AVAILABLE_MAPS} label="Map"></Dropdown>
				</FilterSection>
			{/if}
		{/if}
	{/snippet}

	{#snippet buttons()}
		{#if plot}
			<div class="flex h-full items-end justify-end gap-4">
				<Button onclick={plot?.resetZoom}>
					<i class="bi bi-house me-2"></i>
					<div class="visually-hidden">Reset zoom</div>
				</Button>
				<Button onclick={plot?.downloadSVG}>
					<i class="bi bi-download me-2"></i>
					<div class="visually-hidden">Download SVG</div>
				</Button>
			</div>
		{/if}
	{/snippet}

	{#snippet mainContent()}
		{#if solutionLoading || fetching}
			<Spinner></Spinner>
		{:else if !selectedSolution || !selectedCarrier}
			<!-- Main content is hidden -->
		{:else if !pieData || !lineData || (Object.keys(pieData).length === 0 && Object.keys(lineData).length === 0)}
			<ErrorMessage message="No data to display for the selected options"></ErrorMessage>
		{:else}
			<MapPlot
				bind:this={plot}
				{pieData}
				{lineData}
				{minTotal}
				{maxTotal}
				{minEdge}
				{maxEdge}
				systemCoords={selectedSolution.detail.system.coords}
				{unit}
				map={selectedMap}
				{getContextMenuItems}
			/>
		{/if}
	{/snippet}
</DiagramPage>
