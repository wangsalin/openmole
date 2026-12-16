INSERT INTO "permissions" ("id", "permission_key", "name", "module", "action", "updated_at")
VALUES
    ('operations:dashboard.read', 'dashboard.read', 'Dashboard Read', 'dashboard', 'read', CURRENT_TIMESTAMP),
    ('operations:system.audit.read', 'system.audit.read', 'Audit Log Read', 'system', 'read', CURRENT_TIMESTAMP),
    ('operations:task.read', 'task.read', 'Task Read', 'task', 'read', CURRENT_TIMESTAMP)
ON CONFLICT ("permission_key") DO NOTHING;

UPDATE "menus"
SET "permission_key" = CASE "menu_key"
    WHEN 'dashboard' THEN 'dashboard.read'
    WHEN 'system.audit' THEN 'system.audit.read'
END,
"updated_at" = CURRENT_TIMESTAMP
WHERE ("menu_key" = 'dashboard' AND "permission_key" = 'app.read')
   OR ("menu_key" = 'system.audit' AND "permission_key" = 'system.setting.read');

INSERT INTO "role_permissions" ("id", "role_id", "permission_id")
SELECT 'operations:' || role."id" || ':' || permission."id", role."id", permission."id"
FROM "roles" AS role
CROSS JOIN "permissions" AS permission
WHERE role."is_builtin"
  AND role."data_scope" = 'tenant'
  AND role."role_key" IN ('tenant_owner', 'tenant_admin')
  AND permission."permission_key" IN ('dashboard.read', 'system.audit.read')
  AND permission."status" = 'active'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

INSERT INTO "menus" (
    "id", "parent_id", "menu_key", "title", "path", "permission_key", "sort_order", "updated_at"
)
SELECT entry.menu_key, parent."id", entry.menu_key, entry.title, entry.path,
       entry.permission_key, entry.sort_order, CURRENT_TIMESTAMP
FROM (VALUES
    ('billing', 'billing.orders', 'Orders', '/billing/orders', 'billing.order.read', 10),
    ('billing', 'billing.subscriptions', 'Subscriptions', '/billing/subscriptions', 'billing.subscription.read', 20),
    ('system', 'system.tasks', 'Tasks', '/system/tasks', 'task.read', 40)
) AS entry(parent_key, menu_key, title, path, permission_key, sort_order)
JOIN "menus" AS parent ON parent."menu_key" = entry.parent_key
ON CONFLICT ("menu_key") DO NOTHING;

INSERT INTO "role_menus" ("id", "role_id", "menu_id")
SELECT 'operations:' || role_grant."id" || ':' || menu."id", role_grant."role_id", menu."id"
FROM "menus" AS menu
JOIN "permissions" AS permission ON permission."permission_key" = menu."permission_key"
JOIN "role_permissions" AS role_grant ON role_grant."permission_id" = permission."id"
WHERE menu."menu_key" IN ('dashboard', 'system.audit', 'billing.orders', 'billing.subscriptions', 'system.tasks')
  AND permission."status" = 'active'
  AND EXISTS (
      SELECT 1 FROM "role_menus" AS existing
      JOIN "menus" AS existing_menu ON existing_menu."id" = existing."menu_id"
      WHERE existing."role_id" = role_grant."role_id"
        AND existing_menu."menu_key" NOT IN ('billing.orders', 'billing.subscriptions', 'system.tasks')
  )
ON CONFLICT ("role_id", "menu_id") DO NOTHING;
