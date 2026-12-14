"""The admin console's endpoints, behind the same service token as every other. The Next.js server has checked the
admin's session, MFA and permission, and writes the audit record; this service only answers."""
from __future__ import annotations

from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints, field_validator

from app.admin import console
from app.api import routes
from app.api.models import STRICT, ModelName, Routing
from app.config import ConfigurationError, ProviderSettings, limits, provider_settings
from app.orchestration.routing import model_for
from app.providers.base import Provider, ProviderError
from app.security.authentication import require_service_token
from app.tools.catalog import CatalogError

router = APIRouter(prefix="/v1/admin", dependencies=[Depends(require_service_token)])

SectionKey = Annotated[str, StringConstraints(pattern=r"^[A-Za-z]{1,40}$")]
SectionText = Annotated[str, StringConstraints(min_length=1, max_length=8_000)]


class Zoned(BaseModel):
    model_config = STRICT
    schemaVersion: Literal[1]
    timeZone: str = Field(default="Asia/Kolkata", max_length=64)

    @field_validator("timeZone")
    @classmethod
    def valid_zone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as error:
            raise ValueError("unknown time zone") from error
        return value


class PreviewRequest(Zoned):
    message: str = Field(min_length=1, max_length=2_000)
    allowedTools: list[str] = Field(max_length=32)
    routing: Routing | None = None
    # A reply to run past the guards, as if a model had written it.
    reply: str | None = Field(default=None, max_length=6_000)


class TryRequest(Zoned):
    message: str = Field(min_length=1, max_length=2_000)
    overrides: dict[SectionKey, SectionText] = Field(default_factory=dict, max_length=5)
    model: ModelName | None = None
    # The admin was told what the unpaid tier may do with what they type.
    dataUseAcknowledged: bool


class EvaluateRequest(BaseModel):
    model_config = STRICT
    schemaVersion: Literal[1]
    mode: Literal["replay", "live"]
    sample: int = Field(default=6, ge=1, le=12)
    overrides: dict[SectionKey, SectionText] = Field(default_factory=dict, max_length=5)
    model: ModelName | None = None


def _refuse(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"error": code, "message": message})


def _settings() -> ProviderSettings:
    try:
        return provider_settings()
    except ConfigurationError as error:
        raise _refuse(503, error.code, "The model provider is not configured.") from error


def _provider(settings: ProviderSettings) -> Provider:
    try:
        return routes.provider_factory(settings)
    except ProviderError as error:
        raise _refuse(502, error.code, "The model provider could not be used.") from error


@router.get("/about")
def about() -> dict[str, Any]:
    settings = _settings()
    return {"schemaVersion": 1, **console.describe(settings, limits(settings.provider))}


@router.post("/preview")
def preview(request: PreviewRequest) -> dict[str, Any]:
    settings = _settings()
    try:
        return {"schemaVersion": 1, **console.preview(
            message=request.message, time_zone=request.timeZone, allowed_tools=request.allowedTools, reply=request.reply,
            models=request.routing.model_dump() if request.routing else None, settings=settings, limits=limits(settings.provider))}
    except CatalogError as error:
        raise _refuse(400, "TOOL_SCOPE_INVALID", "A requested tool is outside this product.") from error


@router.post("/try")
async def try_prompt(request: TryRequest) -> dict[str, Any]:
    settings = _settings()
    if settings.data_tier == "unpaid" and not request.dataUseAcknowledged:
        raise _refuse(400, "DATA_USE_ACKNOWLEDGEMENT_REQUIRED", "The unpaid tier may use what is typed here.")
    try:
        return {"schemaVersion": 1, **await console.try_prompt(
            message=request.message, time_zone=request.timeZone, overrides=dict(request.overrides), provider=_provider(settings),
            model=model_for(settings.provider, settings.model, request.model), limits=limits(settings.provider))}
    except console.DraftError as error:
        raise _refuse(400, "DRAFT_INVALID", str(error)) from error
    except ProviderError as error:
        raise _refuse(502, error.code, "The model did not answer.") from error


@router.post("/evaluate")
async def evaluate(request: EvaluateRequest) -> dict[str, Any]:
    """The evaluation cases are fictional, so no data-use acknowledgement is needed."""
    settings = _settings()
    live = request.mode == "live"
    try:
        return {"schemaVersion": 1, **await console.evaluate(
            live=live, sample=request.sample, overrides=dict(request.overrides), provider=_provider(settings) if live else None,
            model=model_for(settings.provider, settings.model, request.model), settings=settings, limits=limits(settings.provider))}
    except console.DraftError as error:
        raise _refuse(400, "DRAFT_INVALID", str(error)) from error
    except console.EvaluationUnavailable as error:
        raise _refuse(503, "EVALUATION_UNAVAILABLE", "The evaluation datasets are not installed with this service.") from error
