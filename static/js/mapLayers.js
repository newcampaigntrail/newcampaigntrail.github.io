(function () { 
  // I found making it its own file would be easier to add it to NCT.
  // To use, all you have to do is add this to your Code 1 or Code 2:
  // The rest of this can basically be ignored (unless you wanna change the engine)
  
  /*
  e.map_layers = [
      {
        id: "first",
        label: "First Half",
        ranges: [[1100, 1124]]
      },
      {
        id: "second",
        label: "Second Half", // This is the label that'll be displayed on the layer buttons themselves
        ranges: [[1125, 1155]],
        existingSeats: {300: 1200, 301: 1342} // Allows you to set pre-existing seats. Useful for stuff like the United States Senate, where 2/3rd of the chamber is not up for grabs in a given election.
      }
    ];
  */

  'use strict';

  let activeLayerId = null; 
  let stateResultsLayers = []; 
  let mapLayers = [];
  let mapResultTime = null;

  function getLayers() { // Checks for valid e.map_layers in mod code
    const config = window.campaignTrail_temp.map_layers;
    if (config == null) return [];
    if (!Array.isArray(config)) {
      console.error('map_layers must be an array.');
      return [];
    }

    const ids = new Set();
    const layers = [];
    for (const layer of config) {
      if (!layer || typeof layer.id !== 'string' || !layer.id ||
          typeof layer.label !== 'string' || !layer.label || ids.has(layer.id)) {
        console.error('Each map layer must have a unique id and a label:', layer);
        continue;
      }

      const states = layer.states ?? [];
      const ranges = layer.ranges ?? [];
      const existingSeats = layer.existingSeats ?? {};
      if (!Array.isArray(states) || !states.every(Number.isInteger) ||
          !Array.isArray(ranges) || !ranges.every((range) =>
            Array.isArray(range) && range.length === 2 &&
            range.every(Number.isInteger) && range[0] <= range[1]) ||
          !existingSeats || typeof existingSeats !== 'object' || Array.isArray(existingSeats) ||
          !Object.entries(existingSeats).every(([candidate, seats]) =>
            /^\d+$/.test(candidate) && Number.isInteger(seats) && seats >= 0)) {
        console.error('Invalid states, ranges, or existingSeats in map layer:', layer);
        continue;
      }

      ids.add(layer.id);
      layers.push({ id: layer.id, label: layer.label, states: new Set(states), ranges, existingSeats });
    }
    return layers;
  }

  function includesState(layer, state) { // Figures out which states/electorates belong where
    const pk = Number(state);
    return layer.states.has(pk) || layer.ranges.some(([min, max]) => pk >= min && pk <= max);
  }

  function currentLayer(layers) { // Determines which layer's the current one
    return layers.find((layer) => layer.id === activeLayerId) || layers[0];
  }

  function makeButtons(layers, onSelect) { // Creates the layer selection buttons!
    const buttons = document.createElement('div');
    buttons.className = 'map-layer-tabs';
    buttons.setAttribute('role', 'group');
    buttons.setAttribute('aria-label', 'Map layers');
    buttons.style.display = 'flex';
    buttons.style.gap = '4px';
    buttons.style.flexWrap = 'wrap';

    for (const layer of layers) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = layer.label;
      button.dataset.layerId = layer.id;
      button.addEventListener('click', () => onSelect(layer));
      buttons.appendChild(button);
    }
    return buttons;
  }

  function updateButtons(buttons, layer) { // Updates the buttons to show you which one you're on.
    buttons.querySelectorAll('button').forEach((button) => {
      const selected = button.dataset.layerId === layer.id;
      button.setAttribute('aria-pressed', String(selected));
      button.style.fontWeight = selected ? 'bold' : '';
    });
  }

  function setupMap(resultTime = null) { // Connects the buttons to the map itself
    const layers = getLayers();
    mapLayers = [];
    mapResultTime = null;
    if (!layers.length) return;

    const container = document.getElementById('map_container');
    const plugin = container && window.jQuery(container).data('plugin-usmap');
    if (!plugin || !plugin.stateShapes) {
      console.error('Map layers could not find the map instance.');
      return;
    }
    mapLayers = layers;
    mapResultTime = resultTime;

    const statesByAbbr = new Map(
      window.campaignTrail_temp.states_json.map((state) => [String(state.fields.abbr), state.pk]),
    );
    const collections = [
      plugin.stateShapes, plugin.stateHitAreas, plugin.labelShapes, plugin.labelTexts, plugin.labelHitAreas,
    ];
    const oldButtons = container.querySelector('.map-layer-tabs');
    if (oldButtons) oldButtons.remove();

    const buttons = makeButtons(layers, (layer) => {
      showLayer(layer);
      document.dispatchEvent(new CustomEvent('maplayerchange'));
    });
    buttons.style.position = 'absolute';
    buttons.style.right = '8px';
    buttons.style.bottom = '8px';
    buttons.style.zIndex = '1';
    buttons.style.flexDirection = 'column';
    buttons.style.alignItems = 'stretch';
    if (window.getComputedStyle(container).position === 'static') container.style.position = 'relative';
    container.appendChild(buttons);

    function showLayer(layer) {
      activeLayerId = layer.id;
      for (const collection of collections) {
        if (!collection) continue;
        for (const [abbr, shape] of Object.entries(collection)) {
          if (!shape?.node) continue;
          const state = statesByAbbr.get(abbr);
          shape.node.style.display = state !== undefined && includesState(layer, state) ? '' : 'none';
        }
      }
      updateButtons(buttons, layer);
      if (mapResultTime !== null) updateMapSummary(mapResultTime);
    }

    showLayer(currentLayer(layers));
  }

  function filterMapResults(results) { // Ensures the estimates are only for the map shown
    if (!mapLayers.length) return null;
    const layer = currentLayer(mapLayers);
    return {
      id: layer.id,
      results: results.filter((result) => includesState(layer, result.state)),
      existingSeats: layer.existingSeats,
    };
  }

  function filterStateResults() { // Likewise, but for the state results
    if (!stateResultsLayers.length) return false;
    const select = document.getElementById('state_tab');
    if (!select) return false;
    const layer = currentLayer(stateResultsLayers);
    let firstVisible = null;
    for (const option of select.options) {
      const visible = includesState(layer, option.value);
      option.hidden = !visible;
      option.style.display = visible ? '' : 'none';
      if (visible && !firstVisible) firstVisible = option;
    }
    if (!select.selectedOptions[0] || select.selectedOptions[0].hidden) {
      if (firstVisible) select.value = firstVisible.value;
      else select.selectedIndex = -1;
    }
    return true;
  }

  function setupStateResults() { // State result dropdown division at the end of the game!
    stateResultsLayers = getLayers();
    if (!stateResultsLayers.length) return;
    const area = document.getElementById('drop_down_area_state');
    const select = document.getElementById('state_tab');
    if (!area || !select) return;

    const buttons = makeButtons(stateResultsLayers, (layer) => {
      activeLayerId = layer.id;
      updateButtons(buttons, layer);
      filterStateResults();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    buttons.style.justifyContent = 'center';
    buttons.style.padding = '8px 0';
    buttons.style.marginBottom = '8px';
    area.parentNode.insertBefore(buttons, area);
    const layer = currentLayer(stateResultsLayers);
    activeLayerId = layer.id;
    updateButtons(buttons, layer);
    filterStateResults();
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function layerTotals(layer, resultTime = Infinity) { // Handles election night calculating
    const data = window.campaignTrail_temp;
    const totals = new Map();
    let totalVotes = 0;
    for (const result of data.final_state_results) {
      if (!includesState(layer, result.state)) continue;
      if (resultTime !== Infinity && !(result.result_time <= resultTime)) continue;
      for (const candidate of result.result) {
        const id = String(candidate.candidate);
        const total = totals.get(id) || { seats: 0, votes: 0 };
        total.seats += candidate.electoral_votes ?? 0;
        total.votes += candidate.votes ?? 0;
        totalVotes += candidate.votes ?? 0;
        totals.set(id, total);
      }
    }
    for (const [id, seats] of Object.entries(layer.existingSeats)) {
      const total = totals.get(id) || { seats: 0, votes: 0 };
      total.seats += seats;
      totals.set(id, total);
    }
    return { totals, totalVotes };
  }

  function updateMapSummary(resultTime) { // Figures out the results 
    if (!mapLayers.length || mapResultTime === null) return;
    const container = document.getElementById('overall_result');
    const list = container?.querySelector('ul');
    const heading = container?.querySelector('h3');
    if (!list || !heading) return;

    mapResultTime = resultTime;
    const data = window.campaignTrail_temp;
    const layer = currentLayer(mapLayers);
    const { totals, totalVotes } = layerTotals(layer, resultTime);
    const candidates = new Map(data.candidate_json.map((candidate) => [String(candidate.pk), candidate.fields]));
    heading.textContent = `${layer.label} Results`;
    list.replaceChildren();
    for (const [id, total] of Array.from(totals.entries()).sort((a, b) =>
      b[1].seats - a[1].seats || b[1].votes - a[1].votes)) {
      const candidate = candidates.get(id);
      const item = document.createElement('li');
      if (candidate?.color_hex) {
        const color = document.createElement('span');
        color.style.backgroundColor = candidate.color_hex;
        color.style.color = candidate.color_hex;
        color.textContent = '--';
        item.appendChild(color);
      }
      const name = candidate?.last_name || candidate?.first_name || `Candidate ${id}`;
      const percent = totalVotes ? total.votes / totalVotes * 100 : 0;
      item.appendChild(document.createTextNode(` ${name}: ${total.seats} / ${percent.toFixed(1)}%`));
      list.appendChild(item);
    }
  }

  function renderResults(selector) { // Part of layersTotal, allows for separate returns in the top-right corner based on each layer's individual election night results.
    const layers = getLayers();
    const original = document.querySelector(selector);
    if (!layers.length || !original) return;

    const data = window.campaignTrail_temp;
    const candidates = new Map(data.candidate_json.map((candidate) => [String(candidate.pk), candidate.fields]));
    const wrapper = document.createElement('div');

    for (const layer of layers) {
      const { totals, totalVotes } = layerTotals(layer);

      const heading = document.createElement('h4');
      heading.textContent = `${layer.label} Results`;
      if (wrapper.childElementCount > 0) heading.style.marginTop = '1.5em';
      wrapper.appendChild(heading);
      const table = document.createElement('table');
      table.className = original.className;
      const header = table.insertRow();
      for (const label of ['Candidate', data.seatName ?? 'Seats', 'Popular Votes', 'Popular Vote %']) {
        const cell = document.createElement('th');
        cell.textContent = label;
        header.appendChild(cell);
      }
      const rows = Array.from(totals.entries()).sort((a, b) =>
        b[1].seats - a[1].seats || b[1].votes - a[1].votes);
      for (const [id, total] of rows) {
        const row = table.insertRow();
        const candidate = candidates.get(id);
        const name = candidate
          ? [candidate.first_name, candidate.last_name].filter(Boolean).join(' ')
          : `Candidate ${id}`;
        const nameCell = row.insertCell();
        nameCell.style.textAlign = 'left';
        if (candidate?.color_hex) {
          const color = document.createElement('span');
          color.style.backgroundColor = candidate.color_hex;
          color.style.color = candidate.color_hex;
          color.textContent = '----';
          nameCell.appendChild(color);
          nameCell.appendChild(document.createTextNode(' '));
        }
        nameCell.appendChild(document.createTextNode(name));
        for (const value of [
          total.seats.toLocaleString(data.numberFormat),
          total.votes.toLocaleString(data.numberFormat),
          `${(totalVotes ? total.votes / totalVotes * 100 : 0).toFixed(1)}%`,
        ]) {
          row.insertCell().textContent = value;
        }
      }
      wrapper.appendChild(table);
    }
    original.replaceWith(wrapper);
  }

  window.MapLayers = { setupMap, filterMapResults, setupStateResults, filterStateResults, renderResults, updateMapSummary }; // Allows other parts of the engine to use this stuff
})();
