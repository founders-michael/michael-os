"""The tools Michael may ask for, from `shared/ai/tool-declarations.json`.

The declarations (name, description, parameters) are the model-facing text and
live in one file both runtimes read. Which tools a request may use is decided
by the Next.js server after authorization; this module only refuses a name
outside the request's product, and checks the argument *shape* the same way the
server's strict Zod schemas do (an object, no unknown keys, required keys
present). Value rules stay with Zod, which runs again before any execution, so
this check is never stricter than the authority behind it.

A declaration may also carry guidance for its result: a note telling the model
how to read it (chosen by the result's own fields, e.g. an empty description),
and for a draft the next step to take. The texts are named once in the file's
`resultGuidance` and are part of Michael's prompt (app/prompts/michael.py);
the executors in Next.js return data only.
"""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from string import Template
from typing import Any

from app.shared import load_shared_json

PRODUCTS = ("lifestyle", "work")


@dataclass(frozen=True)
class ResultNote:
    text: str
    # Every listed field of the result must equal its value (None also matches an absent field).
    when: tuple[tuple[str, Any], ...] = ()

    def applies_to(self, result: dict[str, Any]) -> bool:
        return all(result.get(field) == value for field, value in self.when)


@dataclass(frozen=True)
class ToolDeclaration:
    name: str
    product: str
    description: str
    parameters: dict[str, Any]
    result_notes: tuple[ResultNote, ...] = ()
    # A draft's next step: (when ready to save, when details are missing — "${missing}" lists them).
    next_step: tuple[str, str] | None = None

    def for_model(self) -> dict[str, Any]:
        return {"name": self.name, "description": self.description, "parameters": self.parameters}

    def guide(self, result: Any) -> Any:
        """The result with this tool's guidance: a note first (it survives truncation), a draft's next step last.

        A field the result already carries is left as it is.
        """
        if not isinstance(result, dict):
            return result
        guided = result
        note = next((rule.text for rule in self.result_notes if rule.applies_to(result)), None)
        if note is not None and "note" not in result:
            guided = {"note": note, **guided}
        if self.next_step is not None and isinstance(result.get("readyToSave"), bool) and "nextStep" not in result:
            ready, missing = self.next_step
            details = result.get("missingRequiredDetails")
            listed = ", ".join(str(item) for item in details) if isinstance(details, list) else ""
            guided = {**guided, "nextStep": ready if result["readyToSave"] else Template(missing).substitute(missing=listed)}
        return guided


class CatalogError(Exception):
    pass


@lru_cache(maxsize=1)
def catalog() -> dict[str, ToolDeclaration]:
    data = load_shared_json("ai/tool-declarations.json")
    if data.get("schemaVersion") != 1:
        raise CatalogError("unsupported tool declaration schema")
    guidance = data.get("resultGuidance", {})
    tools: dict[str, ToolDeclaration] = {}
    for entry in data["tools"]:
        parameters = entry["parameters"]
        if entry["product"] not in PRODUCTS or parameters.get("type") != "object" or parameters.get("additionalProperties") is not False:
            raise CatalogError(f"invalid declaration {entry.get('name')}")
        if entry["name"] in tools:
            raise CatalogError(f"duplicate declaration {entry['name']}")
        tools[entry["name"]] = ToolDeclaration(
            entry["name"], entry["product"], entry["description"], parameters,
            result_notes=tuple(_result_note(entry["name"], rule, guidance) for rule in entry.get("resultNotes", [])),
            next_step=_next_step(entry["name"], entry.get("nextStep"), guidance),
        )
    return tools


def _guidance_text(tool: str, key: Any, guidance: dict[str, Any], placeholders: set[str]) -> str:
    text = guidance.get(key) if isinstance(key, str) else None
    if not isinstance(text, str) or not text:
        raise CatalogError(f"{tool}: unknown result guidance {key!r}")
    template = Template(text)
    if not template.is_valid() or set(template.get_identifiers()) != placeholders:
        raise CatalogError(f"{tool}: result guidance {key!r} must use exactly {sorted(placeholders)}")
    return text


def _result_note(tool: str, rule: Any, guidance: dict[str, Any]) -> ResultNote:
    when = rule.get("when", {}) if isinstance(rule, dict) else None
    if not isinstance(when, dict) or not all(isinstance(value, (str, int, float, bool, type(None))) for value in when.values()):
        raise CatalogError(f"{tool}: invalid result note")
    return ResultNote(_guidance_text(tool, rule.get("guidance"), guidance, set()), tuple(when.items()))


def _next_step(tool: str, step: Any, guidance: dict[str, Any]) -> tuple[str, str] | None:
    if step is None:
        return None
    if not isinstance(step, dict) or not tool.startswith("draft_"):
        raise CatalogError(f"{tool}: a next step is for draft tools only")
    return _guidance_text(tool, step.get("ready"), guidance, set()), _guidance_text(tool, step.get("missing"), guidance, {"missing"})


def tools_for(product: str, allowed: list[str]) -> list[ToolDeclaration]:
    """The declarations for this request, in the order the server listed them.

    A name from the other product, or one this service does not know, means the
    caller is wrong about the boundary; it is refused rather than dropped.
    """
    known = catalog()
    selected: list[ToolDeclaration] = []
    for name in allowed:
        declaration = known.get(name)
        if declaration is None or declaration.product != product:
            raise CatalogError(f"tool {name!r} is not available for {product}")
        if declaration not in selected:
            selected.append(declaration)
    return selected


def arguments_have_valid_shape(declaration: ToolDeclaration, arguments: Any) -> bool:
    if not isinstance(arguments, dict):
        return False
    properties = declaration.parameters.get("properties", {})
    if any(key not in properties for key in arguments):
        return False
    return all(key in arguments for key in declaration.parameters.get("required", []))
