'use strict';
const Recommend = (() => {
  // These are long-lived groups. An isolated lunch block or appointment
  // should affect suggested dates but should not permanently split an area.
  const units=typeof module!=='undefined'?require('./units.js'):Units;
  function longest(s){
    const times=s.visits.filter(p=>p.status!=='pass').map(p=>units.duration(s,p));
    return times.length?Math.max(...times):s.hours.duration;
  }
  function settingsFor(s, dates, count) {
    const clean = {...s,hours:{...s.hours,duration:longest(s)}, visits:[], history:[], blocks:[]};
    const capacities = dates.map(date => count(clean, date, null))
      .filter(n => Number.isSafeInteger(n) && n > 0)
      .sort((a,b) => a-b);
    if (!capacities.length) return null;
    const cap = capacities[Math.floor((capacities.length - 1) / 2)];
    const value = s.settings.mode === 'distance' ? s.settings.value : 5;
    return {mode:'distance', value, cap};
  }

  function settings() {
    const dates = Array.from({length:7}, (_,i) => addDays(today, i + 1));
    return settingsFor(state, dates, Calendar.count);
  }

  function panel(points) {
    if (!points.length) return '';
    const plan = settings();
    if (!plan) {
      return `<section class="rec-plan between"><span class="grow"><b>The longest usual visit won’t fit in the next seven days of working hours.</b>
        <small>Adjust availability or choose a manual grouping below.</small></span>
        ${btn('hours','Working hours','clock','btn')}</section>`;
    }
    const groups = Geo.split(points, plan);
    return `<section class="rec-plan between"><span class="grow">
      <b>Suggested grouping · ${num(groups.length,'area')}</b>
      <small>Up to ${num(plan.cap,'visit')} per area based on your hours. Keep every pair within ${plan.value} mi.</small>
      </span>${btn('reviewSuggestion','Review suggestion','right','btn')}</section>`;
  }

  function review() {
    const plan = settings();
    const points = state.visits.filter(M.isLocated);
    if (!plan || !points.length) return actions.group();
    const groups = Geo.split(points, plan);
    const widths = groups.map(g => Geo.span(g));
    const sizes = groups.map(g => g.length);
    const cells = groups.map((g,i) => `<tr>
      <td><details><summary>${esc(M.areaName(g))}</summary>
      <ul>${g.map(p => `<li>${p.name?'<b>'+esc(p.name)+'</b><br>':''}${esc(p.address)}</li>`).join('')}</ul></details></td>
      <td>${sizes[i]}</td><td>${widths[i].toFixed(1)} mi</td>
      </tr>`).join('');
    const left = state.visits.length - points.length;
    modal('Suggested grouping', `<div class="rec-plan">
        <b>${num(groups.length,'area')} for ${num(points.length,'visit')}</b>
        <small>At most ${num(plan.cap,'visit')} per area and ${plan.value} straight-line miles between any two visits.</small>
      </div>
      <p class="hint">A typical workday fits ${num(plan.cap,'visit')} of ${longest(state)} minutes with ${state.hours.gap} minutes between visits. This estimate uses the longest usual visit and your next seven days of working hours before bookings and blocks.</p>
      <div class="scroll rec-list"><table><thead><tr><th>Expand to see visits</th><th>Visits</th><th>Farthest pair</th></tr></thead><tbody>${cells}</tbody></table></div>
      <p class="hint">Applying this plan changes areas only. Check proposed days afterward. Confirmed bookings stay in place.${left?' Locations still needing review will stay unassigned.':''}</p>`,
      btn('group','Compare options','left','ghost')+btn('applySuggestion','Apply suggestion','check','solid'), true);
  }

  function apply() {
    const plan = settings();
    if (!plan || !state.visits.some(M.isLocated)) return actions.group();
    M.regroup(state, plan);
    day = chosen();
    filter = 'all';
    dismiss();
    refresh('Suggested areas applied. Confirmed bookings are unchanged.');
  }

  if (typeof actions !== 'undefined') {
    Object.assign(actions,{reviewSuggestion:review, applySuggestion:apply});
  }
  return {panel, settingsFor};
})();
if (typeof module !== 'undefined') module.exports = Recommend;
