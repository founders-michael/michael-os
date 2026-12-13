"""Every text the engine gives a model, defined once, composed one way, versioned.

A prompt set is a named group of texts with a declared version: the ordered
sections of a system instruction (each naming the products it applies to) and
the other texts of a turn (notes attached to a message, fixed replies).
Placeholders are `${name}` (`string.Template`), so JSON braces in a text are
literal and a missing value fails loudly instead of leaving a gap.

The digest is a hash of the texts themselves, and of any shared file the model
also reads (Michael's tool declarations). `tests/fixtures/golden.json` pins each
set's version and digest together: changing any text fails the golden test
until the fixture is updated in the same commit, with the reason. A version is
fixed once it reaches `main`; a later change there gets a new version. Every
reply's trace names the version and digest that produced it.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from string import Template
from typing import Any, Mapping

from app.shared import load_shared_json

PRODUCTS = ("lifestyle", "work")


@dataclass(frozen=True)
class Section:
    key: str
    text: str
    products: tuple[str, ...] = PRODUCTS
    # A value the turn must have, or the section is left out (the user's chosen name).
    requires: str | None = None


@dataclass(frozen=True)
class PromptSet:
    name: str
    version: str
    sections: tuple[Section, ...] = ()
    texts: Mapping[str, str] = field(default_factory=dict)
    # Shared files the model reads as part of this prompt, folded into the digest.
    shared_files: tuple[str, ...] = ()

    def compose(self, product: str, values: Mapping[str, Any]) -> str:
        """The instruction for one product: its sections in order, filled from `values`, joined by spaces."""
        if product not in PRODUCTS:
            raise ValueError(f"unknown product {product!r}")
        return " ".join(
            Template(section.text).substitute(values)
            for section in self.sections
            if product in section.products and (section.requires is None or values.get(section.requires))
        )

    def text(self, name: str, /, **values: Any) -> str:
        return Template(self.texts[name]).substitute(values)

    def digest(self) -> str:
        content = {
            "name": self.name,
            "version": self.version,
            "sections": [[s.key, list(s.products), s.requires, s.text] for s in self.sections],
            "texts": dict(sorted(self.texts.items())),
            "shared": {path: load_shared_json(path) for path in self.shared_files},
        }
        canonical = json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    def placeholders(self) -> set[str]:
        """Every `${name}` the set uses; a test checks each is one the engine fills."""
        names: set[str] = set()
        for text in [*(s.text for s in self.sections), *self.texts.values()]:
            template = Template(text)
            if not template.is_valid():
                raise ValueError(f"{self.name}: a text has a malformed placeholder")
            names.update(template.get_identifiers())
        return names


def trace_fields(prompt: PromptSet) -> dict[str, str]:
    """How a reply names the prompt that produced it: the version, and the digest's first 12 characters."""
    return {"promptVersion": prompt.version, "promptDigest": prompt.digest()[:12]}
