// TODO: Re-enable these tests with a new dataset.
// They use the dataset `european_electricity_heating_transition`, which has been removed. Update
// the solution names below to a new dataset and create new reference screenshots with
// `--update-snapshots`.

// import { test } from '@playwright/test';
// import {
// 	expectScreenshot,
// 	selectFromDropdown,
// 	selectFromRangeSlider,
// 	selectRadioOption,
// 	selectSolution
// } from './helper';

// const PAGE_URL = '/explorer/map/capacity';

// test('map: default', async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await selectFromDropdown(page, 'Carrier', 'heat');
// 	await expectScreenshot(page, '#map', `eeht_pf/conversion/heat/2022/countries.png`);
// });

// test('map: technology type', async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await selectFromDropdown(page, 'Carrier', 'electricity');
// 	await selectRadioOption(page, 'Technology Type', 'storage');
// 	await expectScreenshot(page, '#map', `eeht_pf/storage-energy/electricity/2022/countries.png`);
// });

// test('map: storage type', async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await selectFromDropdown(page, 'Carrier', 'electricity');
// 	await selectRadioOption(page, 'Technology Type', 'storage');
// 	await selectRadioOption(page, 'Storage Type', 'power');
// 	await expectScreenshot(page, '#map', `eeht_pf/storage-power/electricity/2022/countries.png`);
// });

// test('map: carrier', async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await selectFromDropdown(page, 'Carrier', 'electricity');
// 	await expectScreenshot(page, '#map', `eeht_pf/conversion/electricity/2022/countries.png`);
// });

// test('map: year', async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await selectFromDropdown(page, 'Carrier', 'heat');
// 	await selectFromRangeSlider(page, 'Year', 2050);
// 	await page.getByRole('slider').fill('2050');
// 	await expectScreenshot(page, '#map', `eeht_pf/conversion/heat/2050/countries.png`);
// });

// test('map: underlying map', async ({ page }) => {
// 	await page.goto(PAGE_URL);
// 	await selectSolution(page, 'european_electricity_heating_transition', 'perfect_foresight');
// 	await selectFromDropdown(page, 'Carrier', 'heat');
// 	await selectFromDropdown(page, 'Map', 'NUTS 1 (only Europe)');
// 	await expectScreenshot(page, '#map', `eeht_pf/conversion/heat/2022/nuts-1.png`);
// });
