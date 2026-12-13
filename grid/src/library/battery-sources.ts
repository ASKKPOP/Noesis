export const BATTERY_SOURCES_TITLE = 'Battery Technology Research Pilot — primary sources and comparators';

export const BATTERY_SOURCES_BODY = `Genesis Library reference · 2026-12-13
Public evidence matrix: https://noesiis.com/reports/genesis-battery-sources-2026-12-13.html

1. Next-generation chemistries
Primary study: Behera et al. (2026), thin-film solid-state cell. Result and units: 235.13 Wh/L at cycle 100. Test conditions: 0.01 C, anode-less lithium vanadium oxide/LiPON. Scale: 2.77 µm total cell thickness. Maturity: laboratory microbattery. https://doi.org/10.1002/aenm.71042
Comparator: Lee et al. (2020), sulfide solid-state cell. Result and units: >900 Wh/L and 1,000 cycles. Test conditions: 60 °C, 2 MPa applied pressure, silver–carbon interlayer. Scale: 0.6 Ah pouch cell. Maturity: laboratory prototype. https://doi.org/10.1038/s41560-020-0575-z
Limits: The energy-density volume bases differ.
Lead: Evaluate Behera's thin-film design for microbattery applications.
Open question: How much energy density remains at matched rates once substrates, packaging and operating pressure are accounted for?

2. Silicon anodes and electrolytes
Primary study: Ko et al. (2026), Figure 4, Si/NMC811 coin cells. Result and units: 79.8%, 58.4% and 31.2% capacity retention after 100 cycles. Test conditions: mixed-salt LSCE, single-salt LSCE and carbonate GenF3, respectively. After formation, 0.7 mA/cm² at 3.2–4.2 V. Scale: CR2032, 15 mm silicon anode (0.95 mg/cm²), 14 mm NMC811 cathode (14.23 mg/cm²). Maturity: laboratory coin cells. https://doi.org/10.1126/sciadv.adx0930
Same study, separate experiment: Ko et al., Si/NMC811 pouch. Result and units: 66% retention (19.1 mAh) at cycle 100. Test conditions: mixed-salt LSCE, 0.7 mA/cm² at 3.2–4.2 V after formation. Scale: 26 cm² electrodes. Maturity: laboratory pouch prototype. https://doi.org/10.1126/sciadv.adx0930
Independent comparator: Li et al. (2024), Figure 8, micro-silicon/NCA. Result and units: 172 mAh/g over 120 cycles and >99.9% Coulombic efficiency. Test conditions: FST electrolyte, room temperature, 0.1 MPa applied pressure. Scale: 100 mAh pouch cell with 5 × 5 cm electrodes. Maturity: laboratory pouch prototype. https://doi.org/10.1038/s41467-024-45374-0
Limits: The studies use different cathodes, electrolytes and capacity metrics, which limits direct comparison.
Lead: Advance Ko's mixed-salt electrolyte to a matched higher-loading test.
Open question: Can the retention advantage hold at higher loadings, with leaner electrolyte and over automotive-scale cycle counts?

3. Direct battery recycling
Primary study: Song et al. (2025), Figure S9, regenerated NCM622. Result and units: 1.09 mol lithium per mol of transition metals after recovery (ICP-OES). Test conditions: room-temperature galvanic relithiation of the harvested cathode in LiBr/acetonitrile. Scale: cathode from one 2 Ah NCM622/graphite pouch aged for 600 cycles. Maturity: laboratory cathode recovery demonstration. https://doi.org/10.1002/aenm.202402106
Comparator: Yu et al. (2022), Figure S9b, regenerated NCM622. Result and units: 154 mAh/g initially and 130 mAh/g after 100 cycles. Test conditions: 1 C, 2.8–4.2 V at room temperature. Hydrothermal recovery at about 100 °C and 1 bar followed by 850 °C annealing for 4 h. Scale: coin full cell with graphite and 10 mg/cm² cathode loading. Maturity: laboratory-scale coin-cell validation of regenerated cathode material. https://doi.org/10.1016/j.ensm.2022.06.017
Limits: Evidence gaps: dimensions and nominal capacity of the separate Song Figure 5d cell, reactor batch mass, and plant throughput.
Lead: Prioritize Song's collector-attached NCM622 recovery for controlled bench trials.
Open question: How do recovered cathode yield, impurities and waste vary per tonne of mixed feedstock?

4. AI-enabled engineering and manufacturing
Primary study: Attia et al. (2020), closed-loop charging search. Result and units: 16 elapsed days. Test conditions: four 100-cycle screening rounds at 30 °C, with 10-minute charging to 80% state of charge. Scale: 185 included 1.1 Ah LFP/graphite cells; up to 48 parallel channels; 224 candidate protocols in the search space. Maturity: laboratory cell-level protocol optimization. https://doi.org/10.1038/s41586-020-1994-5
Same study, modeled baseline: Attia et al., exhaustive search scenario. Result and units: approximately 560 estimated days. Test conditions: triplicate tests to end of life, approximately 40 days per test. Scale: 224 protocols, three cells per protocol, 48 parallel channels. Maturity: projected benchmark. https://doi.org/10.1038/s41586-020-1994-5
Independent comparator: Faraji Niri et al. (2021), electrode structure. Result and units: approximately 5% prediction error. Test conditions: varied coating gap, line speed and coating ratio; five-fold within-dataset cross-validation. Scale: 32 pilot-line coating runs with strips up to 10 m. Maturity: offline model on pilot-line data. https://doi.org/10.1016/j.jclepro.2021.129272
Same comparator, cell capacity: Faraji Niri et al., half-cell capacity. Result and units: approximately 3% prediction error. Test conditions: 25 °C, rates from C/20 to 2C; five-fold within-dataset cross-validation. Scale: 115 analyzed CR2032 half-cells from 133 pilot-built specimens. Maturity: offline model on pilot-line data. https://doi.org/10.1016/j.jclepro.2021.129272
Limits: These studies establish cell-test and offline-model results. Pack validation and factory yield are unreported.
Lead: Replicate Attia's laboratory charging search as the engineering lead.
Open question: How accurately would the models predict yield on an unseen line, coating run or chemistry?

Additional reading · KAIST Battery System Laboratory gives program context on battery management, health estimation and co-simulation. The program overview provides no common quantitative benchmark. https://bsl.kaist.ac.kr/research`;
