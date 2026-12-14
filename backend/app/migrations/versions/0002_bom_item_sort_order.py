"""bom_items.sort_order: own line order per BOM (drag & drop)

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-05 20:45:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0002'
down_revision = '0001'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('bom_items', schema=None) as batch_op:
        batch_op.add_column(sa.Column('sort_order', sa.Integer(), nullable=False, server_default='0'))


def downgrade() -> None:
    with op.batch_alter_table('bom_items', schema=None) as batch_op:
        batch_op.drop_column('sort_order')
