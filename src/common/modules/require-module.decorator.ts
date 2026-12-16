import { SetMetadata } from '@nestjs/common';
import { BuiltinModuleId } from './module-registry';

export const REQUIRED_MODULE_KEY = 'required_module';

export function RequireModule(moduleId: BuiltinModuleId) {
  return SetMetadata(REQUIRED_MODULE_KEY, moduleId);
}
