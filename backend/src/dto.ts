import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from "class-validator";
export class JoinDto {
  @IsIn(["visitor", "admin"]) role!: "visitor" | "admin";
  @IsOptional() @IsString() @Length(1, 256) token?: string;
  @IsOptional() @IsString() @Length(1, 256) secret?: string;
}
export class ConversationDto {
  @IsUUID() conversationId!: string;
}
export class MarkReadDto extends ConversationDto {
  @IsInt() @Min(0) @Max(2147483647)
  sequence!: number;
}
export class HistoryDto extends ConversationDto {
  @ValidateIf((_: HistoryDto, value: unknown) => value !== undefined)
  @IsInt() @Min(1) @Max(2147483647)
  cursor?: number;

  @ValidateIf((_: HistoryDto, value: unknown) => value !== undefined)
  @IsInt() @Min(0) @Max(2147483647)
  after?: number;
}
export class MessageDto extends ConversationDto {
  @IsUUID() clientMessageId!: string;
  @IsString() @Length(1, 4000) content!: string;
}
