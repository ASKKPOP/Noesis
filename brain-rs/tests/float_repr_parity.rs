//! `float_repr` writes a float as Python's `repr` does (P-FLOATREPR-01): every case of
//! `brain/parity/fixtures/float_repr.json` — 3,000+ generated doubles, heavy on exact ties at the
//! shortest length, where Python rounds to even (67108864.400390625 is "67108864.40039062").
//! Found by the brain-vs-brain-rs differential (P-LOCALRS-06) on 2026-12-04.

use noesis_brain::json::{self, float_repr, Value};

#[test]
fn floats_are_written_as_python_writes_them() {
    let path = format!("{}/../brain/parity/fixtures/float_repr.json", env!("CARGO_MANIFEST_DIR"));
    let doc = json::parse(&std::fs::read_to_string(&path).expect("fixture")).expect("JSON");
    let Value::Object(o) = doc else { panic!("object") };
    let Some(Value::List(cases)) = json::get(&o, "cases") else { panic!("cases") };
    assert!(cases.len() > 5000);
    let mut ties = 0;
    for case in cases {
        let Value::List(pair) = case else { panic!("pair") };
        let (Value::Str(bits), Value::Str(want)) = (&pair[0], &pair[1]) else { panic!("strings") };
        let x = f64::from_bits(bits.parse::<u64>().expect("bits"));
        let got = float_repr(x);
        assert_eq!(&got, want, "bits {bits}");
        assert_eq!(got.replace("e+", "e").parse::<f64>().expect("reads back").to_bits(), x.to_bits(), "round trip {got}");
        if format!("{:e}", x.abs()) != format!("{:.*e}", format!("{:e}", x.abs()).split('e').next().unwrap().replace('.', "").len() - 1, x.abs()) {
            ties += 1;
        }
    }
    assert!(ties > 0, "the fixture holds no case where the shortest printer and Python differ");
    println!("float_repr: {} cases, {ties} where a shortest-digits printer differs from Python", cases.len());
}
