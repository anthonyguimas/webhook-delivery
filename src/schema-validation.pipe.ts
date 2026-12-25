import { StandardSchemaValidationPipe } from '@nestjs/common'

export class SchemaValidationPipe extends StandardSchemaValidationPipe {
  protected override stripProtoKeys(): void {}
}
