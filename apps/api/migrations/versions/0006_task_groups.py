"""task groups and starred tasks; repeating tasks get a start date, a length and a group"""
import re

from alembic import op
from sqlalchemy import text

revision = "0006"
down_revision = "0005"


def upgrade() -> None:
    # Each person has their own copy of these tables, so every copy changes.
    people = op.get_bind().execute(text("SELECT schema_name FROM users")).scalars().all()
    for s in sorted({"public", *people}):
        if not re.fullmatch(r"public|u_[0-9a-f]{32}", s):
            raise ValueError("Bad schema name.")
        op.execute(f'''ALTER TABLE "{s}".planner_items ADD COLUMN group_id UUID,
                       ADD COLUMN important BOOLEAN NOT NULL DEFAULT FALSE''')
        op.execute(f'''ALTER TABLE "{s}".routines ADD COLUMN start_date DATE,
                       ADD COLUMN duration_min INTEGER CHECK (duration_min > 0), ADD COLUMN group_id UUID,
                       ADD COLUMN important BOOLEAN NOT NULL DEFAULT FALSE''')
        op.execute(f'''
            CREATE TABLE "{s}".task_groups (
                id UUID PRIMARY KEY, name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
                rev BIGINT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ)''')
        op.execute(f'CREATE INDEX ON "{s}".task_groups (rev)')
        op.execute(f'''CREATE TRIGGER touch BEFORE INSERT OR UPDATE ON "{s}".task_groups
                       FOR EACH ROW EXECUTE FUNCTION public.touch_row()''')


def downgrade() -> None:
    raise NotImplementedError("Restore from a backup or Neon branch instead of dropping data.")
