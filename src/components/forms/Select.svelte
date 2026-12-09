<script lang="ts" generics="T extends string | string[]">
	import { slide } from 'svelte/transition';

	interface Option {
		text: string;
		value: string;
	}

	interface Props {
		id: string;
		label: string;
		placeholder?: string;
		multiple?: boolean;
		disabled?: boolean;
		options: Option[];
		value: T | null;
		hasError?: boolean;
		onUpdate: (value: T) => void;
		/**
		 * If given, options are rendered as links to this URL, so that they can be opened in a new
		 * tab with Ctrl/Cmd+click, middle click, or the browser's context menu.
		 */
		getOptionHref?: (value: string) => string;
	}
	let {
		id,
		label,
		placeholder = 'Select an option',
		multiple = false,
		disabled = false,
		options,
		value = $bindable(multiple ? ([] as string[]) : null) as T | null,
		hasError = false,
		onUpdate,
		getOptionHref
	}: Props = $props();

	let open: boolean = $state(false);

	let container = $state<HTMLElement>();

	let selectedOptions: string[] = $derived.by(() => {
		if (multiple) {
			// return selected values in the same order as options
			return options
				.filter((opt) => (value as string[]).includes(opt.value))
				.map((opt) => opt.value);
		}
		return [value] as string[];
	});

	function getLabel(val: T | null): string {
		const option = options.find((opt) => opt.value === val);
		return option ? option.text : '';
	}

	function isSelected(option: Option): boolean {
		if (multiple) {
			return (value as string[]).includes(option.value);
		} else {
			return value === option.value;
		}
	}

	function openDropdown() {
		if (disabled) return;
		open = !open;
	}

	function selectOption(newValue: string) {
		if (multiple) {
			const newValueArray = Array.isArray(value) ? value.slice() : [];
			if (newValueArray?.includes(newValue)) {
				newValueArray.splice(newValueArray.indexOf(newValue), 1);
			} else {
				newValueArray?.push(newValue);
			}
			value = newValueArray as T;
		} else {
			open = false;
			if (newValue === value) return;
			value = newValue as T;
		}
		onUpdate(value as T);
	}

	function clickOptionLink(event: MouseEvent, value: string) {
		// Let the browser open the link in a new tab or window when a modifier key is held.
		if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
		event.preventDefault();
		selectOption(value);
	}

	function deselectOption(event: Event, deselectedValue: string) {
		event.stopPropagation();
		selectOption(deselectedValue);
		(container?.firstChild as HTMLElement)?.focus();
	}

	function loseFocus(event: FocusEvent) {
		// close dropdown when clicking outside the component
		if (!(event.relatedTarget instanceof HTMLElement) || !container) {
			open = false;
			return;
		}
		const relatedTarget = event.relatedTarget;
		if (container?.contains(relatedTarget)) return;
		open = false;
	}

	let previousOptions: string | null = null;

	function optionsTag(): string {
		return JSON.stringify(options.map((opt) => opt.value));
	}

	$effect(() => {
		// break infinite loop by checking if options have changed
		if (previousOptions !== null && previousOptions === optionsTag()) return;
		previousOptions = optionsTag();

		// if some value is not in options, reset it and print warning
		if (multiple && (value as string[]).some((val) => options.every((opt) => opt.value !== val))) {
			const allValues = options.map((opt) => opt.value);
			console.warn(
				`[Select] ${label}: Some selected values are not in options. Selecting all options:`,
				allValues
			);
			value = allValues as T;
		} else if (!multiple && value && !options.find((opt) => opt.value === value)) {
			console.warn(
				`[Select] ${label}: Selected value "${value}" is not in options. Resetting value to \`null\`.`
			);
			value = null;
		}
		onUpdate(value as T);
	});
</script>

{#snippet optionContent(option: Option)}
	<span class="block truncate">{option.text}</span>
	{#if isSelected(option)}
		<span
			class="absolute inset-y-0 right-0 flex items-center pr-2 text-gray-600 dark:text-gray-300"
		>
			<i class="bi bi-check-lg"></i>
		</span>
	{/if}
{/snippet}

<input type="hidden" bind:value {id} />
<div class="relative mb-2" bind:this={container}>
	<div
		class={[
			'relative w-full cursor-pointer rounded-md py-2 pr-6 pl-2',
			'border border-gray-400 bg-white dark:border-gray-600 dark:bg-gray-800',
			disabled && 'opacity-50',
			hasError && 'border-2 border-red-500 dark:border-red-400'
		]}
		onclick={openDropdown}
		onkeypress={(e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				openDropdown();
				e.preventDefault();
			}
		}}
		onblur={loseFocus}
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-controls={id + '-listbox'}
		aria-label={label}
		role="combobox"
		tabindex={0}
	>
		{#if !multiple && value}
			<div class="block truncate">
				{getLabel(value)}
			</div>
		{:else if multiple && Array.isArray(value) && value.length > 0}
			<div class="my-0.5 flex flex-wrap gap-2">
				{#each selectedOptions as val (val)}
					<div class="flex items-center truncate rounded-md bg-blue-500 text-xs text-white">
						<div class="px-2 py-0.5">
							{getLabel(val as T)}
						</div>
						<button
							class="border-l border-black px-0.5 py-0 text-lg/1 dark:border-white"
							onpointerdown={(event) => event.preventDefault()}
							onclick={(event) => deselectOption(event, val)}
							aria-label="Deselect option"
						>
							<i class="bi bi-x"></i>
						</button>
					</div>
				{/each}
			</div>
		{:else}
			<div class="truncate text-gray-500 dark:text-gray-400">
				{placeholder}
			</div>
		{/if}
		<div
			class={[
				'handle absolute inset-y-0 right-0 flex items-center pr-2',
				'transition-transform duration-300',
				open && '-scale-y-100',
				hasError && 'text-red-500 dark:text-red-400'
			]}
		>
			<i class={['bi bi-chevron-down']}></i>
		</div>
	</div>

	{#if open}
		<div
			class={[
				'absolute z-10 max-h-[min(60vh,36rem)] w-full overflow-auto py-1 focus:outline-none',
				'flex flex-col items-start',
				'bg-white dark:bg-gray-800',
				'rounded-md shadow-lg ring-1 shadow-black/20 ring-black dark:shadow-white/10 dark:ring-gray-400'
			]}
			id={id + '-listbox'}
			transition:slide={{ duration: 300 }}
		>
			{#each options as option (option.value)}
				{@const optionClass = [
					'relative block w-full cursor-pointer py-2 pr-6 pl-2 text-left select-none',
					isSelected(option)
						? 'bg-blue-200 hover:bg-blue-300 dark:bg-blue-800 dark:hover:bg-blue-700'
						: 'hover:bg-gray-100 dark:hover:bg-gray-700'
				]}
				{#if getOptionHref}
					<!-- Full URL of the current page with another value, opened in a new tab -->
					<!-- eslint-disable svelte/no-navigation-without-resolve -->
					<a
						class={optionClass}
						href={getOptionHref(option.value)}
						title="Ctrl+click or right-click to open in a new tab"
						onpointerdown={(event) => event.preventDefault()}
						onclick={(event) => clickOptionLink(event, option.value)}
						onkeydown={(event) => {
							if (event.key === ' ') {
								event.preventDefault();
								selectOption(option.value);
							}
						}}
						onblur={loseFocus}
						role="option"
						aria-selected={isSelected(option)}
						aria-label={option.text}
					>
						{@render optionContent(option)}
					</a>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				{:else}
					<button
						class={optionClass}
						onpointerdown={(event) => event.preventDefault()}
						onclick={() => selectOption(option.value)}
						onblur={loseFocus}
						role="option"
						aria-selected={isSelected(option)}
						aria-label={option.text}
					>
						{@render optionContent(option)}
					</button>
				{/if}
			{/each}
		</div>
	{/if}
</div>
