"""Versioned pathway graph. Goal balances stay in the ledger."""

from datetime import date
from graphlib import CycleError, TopologicalSorter
from typing import Literal

from pydantic import BaseModel, Field, NonNegativeInt, PositiveInt, model_validator
from sqlalchemy import JSON, Column, ForeignKey, Integer
from sqlalchemy.orm.attributes import flag_modified

from app.database import Base
from app.services import goal_tracking as goals


class MapRecord(Base):
    __tablename__ = "constellation_maps"
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    revision = Column(Integer, nullable=False)
    data = Column(JSON, nullable=False)
    __mapper_args__ = {"version_id_col": revision}


class Edge(BaseModel):
    id: PositiveInt
    hard: bool


class Milestone(BaseModel):
    id: PositiveInt
    name: str = Field(min_length=1, max_length=100)
    icon: str = Field(pattern=r"^[a-z0-9-]{1,64}$")
    note: str = Field("", max_length=260)
    kind: Literal["custom", "goal"]
    goalId: PositiveInt | None = None
    paths: list[NonNegativeInt]
    parents: list[Edge]
    first: date | None = None
    due: date | None = None
    done: bool = False
    archived: bool = False
    byPath: bool = False
    unlocked: bool = False


class Graph(BaseModel):
    paths: list[tuple[str, str]] = Field(default_factory=list, max_length=500)
    nodes: list[Milestone] = Field(default_factory=list, max_length=3000)
    archived: list[tuple[NonNegativeInt, list[PositiveInt]]] = Field(default_factory=list)
    mode: Literal["Vertical", "Horizontal", "Free"] | None = None
    free: dict[PositiveInt, tuple[float, float]] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_graph(self):
        import re

        for name, color in self.paths:
            if not 1 <= len(name.strip()) <= 32 or not re.fullmatch(r"#[a-fA-F0-9]{6}", color):
                raise ValueError("Invalid pathway")
        ids = {n.id for n in self.nodes}
        archived = dict(self.archived)
        if len(ids) != len(self.nodes) or len(archived) != len(self.archived):
            raise ValueError("Duplicate milestone or archive")
        for i, members in self.archived:
            if i >= len(self.paths) or not set(members) <= ids:
                raise ValueError("Invalid archive")
        graph = TopologicalSorter()
        for n in self.nodes:
            if any(i >= len(self.paths) or i in archived for i in n.paths):
                raise ValueError("Invalid pathway reference")
            if not n.paths and not n.archived:
                raise ValueError("Choose a pathway")
            if any(edge.id not in ids for edge in n.parents):
                raise ValueError("Missing milestone")
            graph.add(n.id, *(edge.id for edge in n.parents))
        try:
            graph.prepare()
        except CycleError as exc:
            raise ValueError("Circular milestone connection") from exc
        return self


class MapCommand(BaseModel):
    revision: NonNegativeInt
    graph: Graph
    create: goals.GoalCommand | None = None
    milestone: PositiveInt | None = None


def snapshot(db, user):
    row = db.get(MapRecord, user)
    return dict(revision=row.revision, graph=row.data) if row else dict(revision=0, graph={})


def detach(db, user, goal_id):
    row = db.get(MapRecord, user)
    if row:
        for node in row.data["nodes"]:
            if node.get("goalId") == goal_id:
                node["goalId"] = None
                flag_modified(row, "data")


def save(db, user, command, groups, state):
    row = db.get(MapRecord, user)
    goals.require(
        command.revision == (row.revision if row else 0), "Map changed. Reload and retry."
    )
    graph = command.graph
    targets = {g.id for g in goals.targets(db, user)}
    for node in graph.nodes:
        if node.goalId is not None:
            goals.require(node.kind == "goal" and node.goalId in targets, "Goal unavailable.")
    if command.create:
        c = command.create
        node = next((n for n in graph.nodes if n.id == command.milestone), None)
        goals.require(node and node.kind == "goal" and not node.goalId, "Choose a milestone.")
        goals.require(c.action == "save" and not c.id, "Expected a new goal.")
        node.goalId = goals.change(db, c, user, groups, state)
        tracking = db.get(goals.GoalTracking, node.goalId)
        tracking.data = dict(tracking.data, constellation=True, icon=node.icon)
    if not row:
        row = MapRecord(user_id=user)
        db.add(row)
    row.data = graph.model_dump(mode="json")
    db.flush()
    return row.revision
