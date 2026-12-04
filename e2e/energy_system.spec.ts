// TODO: Re-enable the energy system tests with a new dataset.
// These tests used the dataset `european_electricity_heating_transition`, which has been removed.
// In addition, the layout of the Sankey diagram has been reworked, so the reference screenshots in
// `energy_system.spec.ts-snapshots` are outdated: create new ones with `--update-snapshots`.

// import { test } from '@playwright/test';
// import {
// 	expectScreenshot,
// 	selectFromMultiSelect,
// 	selectFromRangeSlider,
// 	selectSolution
// } from './helper';

// const PAGE_URL = '/explorer/energy_system';

// test(`energy system: default`, async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await expectScreenshot(page, '#diagram', `eeht_pf/all_carriers/2022/all_nodes.png`);
// });

// test('energy system: carriers', async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await selectFromMultiSelect(page, 'Carriers', ['biomass']);
// 	await expectScreenshot(page, '#diagram', `eeht_pf/biomass/2022/all_nodes.png`);
// });

// test('energy system: year', async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await selectFromRangeSlider(page, 'Year', 2050);
// 	await expectScreenshot(page, '#diagram', `eeht_pf/all_carriers/2050/all_nodes.png`);
// });

// test('energy system: nodes', async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await selectFromMultiSelect(page, 'Nodes', ['DE']);
// 	await expectScreenshot(page, '#diagram', `eeht_pf/all_carriers/2022/node-DE.png`);
// });
