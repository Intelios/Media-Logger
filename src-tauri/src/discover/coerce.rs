//! Coerces tool-call arguments into the JSON types declared by their schema
//! before execution (adapted from WackCode `wack-agent/src/coerce.rs`).
//!
//! Especially helpful for local models that emit `"10"` instead of `10`,
//! stringified JSON arrays, or `null` for non-nullable optional fields.

use serde_json::{Map, Number, Value};

pub fn coerced(input: &Value, schema: &Value) -> Value {
    let mut value = input.clone();
    coerce(&mut value, schema);
    value
}

fn coerce(value: &mut Value, schema: &Value) {
    let declared = types(schema);
    if !declared.is_empty()
        && !declared.iter().any(|kind| fits(value, kind))
        && let Some(converted) = declared
            .iter()
            .find_map(|kind| convert(value, kind, schema))
    {
        *value = converted;
    }
    match value {
        Value::Object(map) => coerce_object(map, schema),
        Value::Array(items) => {
            if let Some(item) = schema.get("items").filter(|item| item.is_object()) {
                for element in items {
                    coerce(element, item);
                }
            }
        }
        _ => {}
    }
}

fn coerce_object(map: &mut Map<String, Value>, schema: &Value) {
    let Some(properties) = schema.get("properties").and_then(Value::as_object) else {
        return;
    };
    let required: Vec<&str> = schema
        .get("required")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    map.retain(|key, value| {
        let optional = !required.contains(&key.as_str());
        !(value.is_null()
            && optional
            && properties
                .get(key)
                .is_some_and(|property| !allows_null(property)))
    });
    for (key, value) in map.iter_mut() {
        if let Some(property) = properties.get(key) {
            coerce(value, property);
        }
    }
}

fn types(schema: &Value) -> Vec<&str> {
    match schema.get("type") {
        Some(Value::String(kind)) => vec![kind.as_str()],
        Some(Value::Array(kinds)) => kinds.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    }
}

fn allows_null(schema: &Value) -> bool {
    let declared = types(schema);
    declared.is_empty() || declared.contains(&"null")
}

fn fits(value: &Value, kind: &str) -> bool {
    match kind {
        "string" => value.is_string(),
        "integer" => value.is_i64() || value.is_u64(),
        "number" => value.is_number(),
        "boolean" => value.is_boolean(),
        "array" => value.is_array(),
        "object" => value.is_object(),
        "null" => value.is_null(),
        _ => true,
    }
}

fn convert(value: &Value, kind: &str, schema: &Value) -> Option<Value> {
    match (kind, value) {
        ("integer", Value::String(text)) => integer(text.trim()),
        ("integer", Value::Number(number)) => {
            let float = number.as_f64()?;
            (float.is_finite() && float.fract() == 0.0 && float.abs() < 9_007_199_254_740_992.0)
                .then(|| Value::from(float as i64))
        }
        ("number", Value::String(text)) => {
            let text = text.trim();
            integer(text)
                .or_else(|| text.parse::<f64>().ok().and_then(Number::from_f64).map(Value::Number))
        }
        ("boolean", Value::String(text)) => match text.trim().to_ascii_lowercase().as_str() {
            "true" => Some(Value::Bool(true)),
            "false" => Some(Value::Bool(false)),
            _ => None,
        },
        ("boolean", Value::Number(number)) => match number.as_f64() {
            Some(1.0) => Some(Value::Bool(true)),
            Some(0.0) => Some(Value::Bool(false)),
            _ => None,
        },
        ("string", Value::Number(number)) => Some(Value::String(number.to_string())),
        ("string", Value::Bool(flag)) => Some(Value::String(flag.to_string())),
        ("array", Value::String(text)) => match serde_json::from_str::<Value>(text.trim()) {
            Ok(parsed @ Value::Array(_)) => Some(parsed),
            Ok(parsed @ Value::Object(_)) if item_types(schema).contains(&"object") => {
                Some(Value::Array(vec![parsed]))
            }
            _ if item_types(schema).contains(&"string") => Some(Value::Array(vec![value.clone()])),
            _ => None,
        },
        ("array", Value::Object(_))
            if item_types(schema).is_empty() || item_types(schema).contains(&"object") =>
        {
            Some(Value::Array(vec![value.clone()]))
        }
        ("object", Value::String(text)) => serde_json::from_str::<Value>(text.trim())
            .ok()
            .filter(Value::is_object),
        _ => None,
    }
}

fn item_types(schema: &Value) -> Vec<&str> {
    schema.get("items").map(types).unwrap_or_default()
}

fn integer(text: &str) -> Option<Value> {
    text.parse::<i64>()
        .map(Value::from)
        .or_else(|_| text.parse::<u64>().map(Value::from))
        .ok()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn coerces_primitives_arrays_and_drops_optional_nulls() {
        let schema = json!({
            "type": "object",
            "properties": {
                "query": { "type": "string" },
                "limit": { "type": "integer" },
                "entryTypes": { "type": "array", "items": { "type": "string" } },
                "yearMin": { "type": "integer" }
            },
            "required": ["query"]
        });
        let input = json!({
            "query": 2001,
            "limit": "12",
            "entryTypes": "Movie",
            "yearMin": null
        });
        assert_eq!(
            coerced(&input, &schema),
            json!({
                "query": "2001",
                "limit": 12,
                "entryTypes": ["Movie"]
            })
        );
    }
}
