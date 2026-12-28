"""Local record identity and revision tracking. No remote transport or account required."""

# Only private entities are eligible. Quote caches and derived alerts stay on the device.
ENTITIES = {
    "accounts": "id",
    "holdings": "id",
    "transactions": "id",
    "goals": "id",
    "scheduled_tasks": "id",
    "user_settings": "id",
    "constellation_maps": "user_id",
}
