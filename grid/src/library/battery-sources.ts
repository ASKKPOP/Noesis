export const BATTERY_SOURCES_TITLE = 'Battery Technology Research Pilot — primary sources and comparators';

export const BATTERY_SOURCES_BODY = `Genesis Library reference · 2026-12-13
Public evidence matrix: https://noesiis.com/reports/genesis-battery-sources-2026-12-13.html

1. Next-generation chemistries
Lead: Behera et al. (2026), anode-less lithium vanadium oxide / LiPON thin-film solid-state microbattery. Reported 235.13 Wh/L at cycle 100 and 0.01 C. Scale: 2.77 µm total thickness. Maturity: laboratory microbattery. https://doi.org/10.1002/aenm.71042
Comparator: Lee et al. (2020), sulfide solid electrolyte with a silver-carbon interlayer. Reported more than 900 Wh/L and 1,000 cycles. Conditions: sulfide pouch setup at 60 °C with 2 MPa applied pressure. Scale: 0.6 Ah pouch cell. Maturity: laboratory prototype. The prototype and microbattery use different constructions and volume bases. https://doi.org/10.1038/s41560-020-0575-z
Open question: How much energy density remains when both designs are evaluated at matched rates with substrates, packaging and any operating pressure accounted for?

2. Silicon anodes and electrolytes
Lead and matched controls: Ko et al. (2026), Figure 4. Si|NMC811 coin cells retained 79.8% capacity after 100 cycles with mixed-salt ether LSCE, versus 58.4% with single-salt LSCE and 31.2% with carbonate GenF3. Following formation, cells cycled at 0.7 mA/cm² over 3.2–4.2 V. Maturity: laboratory coin cells. Separate pouch result: 66% (19.1 mAh) at cycle 100. Conditions: mixed-salt LSCE at 0.7 mA/cm² over 3.2–4.2 V after formation. Scale: 26 cm² electrodes. Maturity: laboratory pouch prototype. https://doi.org/10.1126/sciadv.adx0930
Independent comparator: Li et al. (2024), Figure 8. A 100 mAh micro-silicon/NCA laboratory pouch cell with an FST electrolyte and 5 × 5 cm electrodes was tested at room temperature. The authors reported 172 mAh/g over 120 cycles and Coulombic efficiency above 99.9%. Figure 8 shows 0.1 MPa applied pressure. Maturity: laboratory pouch prototype. Its cathode, electrolyte, and metrics differ from Ko et al.'s tests, so the results cannot establish a head-to-head ranking. https://doi.org/10.1038/s41467-024-45374-0
Open question: Can the retention advantage persist with leaner electrolyte, higher loading and automotive-scale cycle counts?

3. Direct battery recycling
Lead: Song et al. (online 2024, issue 2025), galvanic relithiation at room temperature of NCM622 cathodes from an aged 2 Ah pouch cell. With in-cell restoration, the recovered cathode delivered 167.6 mAh/g at 0.1 C in a lab full-cell test. Maturity: laboratory recovery experiment. The 1,000 tonnes/year value is a throughput assumption in the EverBatt simulation. Maturity of that result: modeled scenario with no measured plant throughput. https://doi.org/10.1002/aenm.202402106
Comparator: Yu et al. (2022), redox-mediated hydrothermal relithiation of separated NCM cathodes, including cycled NCM622. The authors reported relithiation at about 100 °C and 1 bar compared with 220 °C and about 25 bar for the reference process. Scale: batches of separated cathode material. Maturity: laboratory material recovery. Plant batch mass and throughput are outside this comparison. https://doi.org/10.1016/j.ensm.2022.06.017
Open question: What are the recovered cathode yield, impurity limits and waste per tonne on heterogeneous feedstock?

4. AI-enabled battery engineering and manufacturing
Lead: KAIST Battery System Laboratory lists AI-assisted battery management, health estimation and electrochemical co-simulation. Maturity: university research program. Units, test conditions, and sample scale are unavailable for a shared benchmark, so this row makes no quantitative claim. https://bsl.kaist.ac.kr/research
Engineering comparator: Attia et al. (2020) identified high-cycle-life protocols from 224 candidates in 16 days. Conditions: 10-minute protocols to 80% state of charge, tested at 30 °C. Scale: 1.1 Ah LFP/graphite cylindrical cells. Maturity: laboratory protocol optimization. The greater-than-500-day baseline is an exhaustive-search estimate under the same study design. https://doi.org/10.1038/s41586-020-1994-5
Manufacturing comparator: Faraji Niri et al. (2021) reported about 5% prediction error for coated-electrode properties and 3% for cell characteristics in a controlled coating experiment varying bar gap, line speed and coating ratio. Scale: 133 half-cells from the Warwick pilot line. Maturity: pilot-scale data and model evaluation. Factory yield was outside the study. https://doi.org/10.1016/j.jclepro.2021.129272
Open question: Do the models retain calibration on an unseen line, coating run or cell chemistry, and do operators see a measurable yield benefit?`;
