//! Conformance checks against the upstream `schema.json` files (MMDVM-Host,
//! YSFGateway, DMRGateway) at the pinned commits.
//!
//! Upstream's files aren't strict JSON Schema: fields sit directly under
//! each message type (not under `properties`), with `$ref`s into `$defs`. A
//! generic validator would accept anything, so this walks the file's actual
//! layout: one top-level type per message, required fields present, no
//! unknown fields, types, enums, ranges and string lengths as declared.

use serde_json::Value;

/// Keywords that describe a field rather than name a sub-field.
const KEYWORDS: &[&str] = &[
    "type",
    "required",
    "enum",
    "minimum",
    "maximum",
    "maxLength",
    "items",
    "$ref",
];

/// One upstream schema file.
#[derive(Debug, Clone)]
pub struct Schema {
    root: Value,
}

impl Schema {
    pub fn parse(text: &str) -> Result<Self, serde_json::Error> {
        Ok(Self {
            root: serde_json::from_str(text)?,
        })
    }

    /// Problems with one published message (`{"<Type>": {...}}`); empty = conforms.
    #[must_use]
    pub fn check(&self, payload: &Value) -> Vec<String> {
        let mut errs = Vec::new();
        let Some(obj) = payload.as_object() else {
            return vec!["message is not a JSON object".into()];
        };
        if obj.len() != 1 {
            errs.push(format!("expected one top-level type, got {}", obj.len()));
        }
        for (kind, body) in obj {
            match self.root.get(kind) {
                Some(spec) if kind != "$defs" => self.value(body, spec, kind, &mut errs),
                _ => errs.push(format!("unknown message type `{kind}`")),
            }
        }
        errs
    }

    fn resolve<'a>(&'a self, spec: &'a Value) -> &'a Value {
        spec.get("$ref")
            .and_then(Value::as_str)
            .and_then(|r| r.strip_prefix("#/$defs/"))
            .and_then(|name| self.root.get("$defs")?.get(name))
            .unwrap_or(spec)
    }

    fn value(&self, val: &Value, spec: &Value, path: &str, errs: &mut Vec<String>) {
        let spec = self.resolve(spec);
        if let Some(t) = spec.get("type") {
            let types: Vec<&str> = match t {
                Value::String(s) => vec![s.as_str()],
                Value::Array(a) => a.iter().filter_map(Value::as_str).collect(),
                _ => vec![],
            };
            if !types.iter().any(|t| type_matches(val, t)) {
                errs.push(format!("{path}: expected {}, got {val}", types.join("|")));
                return;
            }
        }
        if let Some(Value::Array(allowed)) = spec.get("enum")
            && !allowed.contains(val)
        {
            errs.push(format!(
                "{path}: {val} not in {}",
                Value::Array(allowed.clone())
            ));
        }
        if let Some(x) = val.as_f64() {
            if spec
                .get("minimum")
                .and_then(Value::as_f64)
                .is_some_and(|m| x < m)
            {
                errs.push(format!("{path}: {x} below minimum"));
            }
            if spec
                .get("maximum")
                .and_then(Value::as_f64)
                .is_some_and(|m| x > m)
            {
                errs.push(format!("{path}: {x} above maximum"));
            }
        }
        if let (Some(s), Some(max)) = (val.as_str(), spec.get("maxLength").and_then(Value::as_u64))
            && s.chars().count() as u64 > max
        {
            errs.push(format!("{path}: longer than {max} characters"));
        }
        if let (Some(items), Some(arr)) = (spec.get("items"), val.as_array()) {
            for (i, v) in arr.iter().enumerate() {
                self.value(v, items, &format!("{path}[{i}]"), errs);
            }
        }
        if let (Some(obj), Some(fields)) = (val.as_object(), spec.as_object()) {
            if let Some(Value::Array(req)) = spec.get("required") {
                for r in req.iter().filter_map(Value::as_str) {
                    if !obj.contains_key(r) {
                        errs.push(format!("{path}: missing required `{r}`"));
                    }
                }
            }
            let has_subfields = fields.keys().any(|k| !KEYWORDS.contains(&k.as_str()));
            for (k, v) in obj {
                match fields.get(k) {
                    Some(sub) if !KEYWORDS.contains(&k.as_str()) => {
                        self.value(v, sub, &format!("{path}.{k}"), errs);
                    }
                    _ if has_subfields => errs.push(format!("{path}: unknown field `{k}`")),
                    _ => {}
                }
            }
        }
    }
}

fn type_matches(val: &Value, t: &str) -> bool {
    match t {
        "string" => val.is_string(),
        "integer" => val.is_i64() || val.is_u64(),
        "number" => val.is_number(),
        "boolean" => val.is_boolean(),
        "array" => val.is_array(),
        "object" => val.is_object(),
        "null" => val.is_null(),
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn schema() -> Schema {
        Schema::parse(
            r##"{"$defs": {"ts": {"type": "string"}, "slot": {"type": "integer", "enum": [1, 2]},
                 "rssi": {"type": "integer", "minimum": -200, "maximum": -10}},
                 "DMR": {"type": "object", "timestamp": {"$ref": "#/$defs/ts"},
                         "slot": {"$ref": "#/$defs/slot"},
                         "rssi": {"min": {"$ref": "#/$defs/rssi"}, "ave": {"$ref": "#/$defs/rssi"}},
                         "required": ["timestamp", "slot"]}}"##,
        )
        .unwrap()
    }

    #[test]
    fn accepts_conforming_message() {
        let ok = json!({"DMR": {"timestamp": "t", "slot": 2, "rssi": {"min": -60, "ave": -55}}});
        assert_eq!(schema().check(&ok), Vec::<String>::new());
    }

    #[test]
    fn reports_each_kind_of_problem() {
        let s = schema();
        let errs = |v: Value| s.check(&v);
        assert!(errs(json!({"Nope": {}}))[0].contains("unknown message type"));
        assert!(errs(json!({"DMR": {"timestamp": "t"}}))[0].contains("missing required `slot`"));
        assert!(errs(json!({"DMR": {"timestamp": "t", "slot": 3}}))[0].contains("not in"));
        assert!(
            errs(json!({"DMR": {"timestamp": "t", "slot": 1, "extra": 1}}))[0]
                .contains("unknown field")
        );
        assert!(
            errs(json!({"DMR": {"timestamp": "t", "slot": 1, "rssi": {"ave": -55.5}}}))[0]
                .contains("expected integer")
        );
        assert!(
            errs(json!({"DMR": {"timestamp": "t", "slot": 1, "rssi": {"ave": -5}}}))[0]
                .contains("above maximum")
        );
        assert_ne!(
            errs(json!({"DMR": {"timestamp": "t", "slot": 1}, "YSF": {}})),
            Vec::<String>::new()
        );
    }
}
