import {
  downloadQuerySchema,
  fileLinkSchema,
  fileParamSchema,
  linkRequestSchema,
  uploadedSchema,
  uploadQuerySchema,
} from '@messenger/shared/schemas/api/files';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { pipeline } from 'node:stream/promises';
import { CurrentAuth, Public, type Auth } from '../../common/auth';
import { IpLimit } from '../../common/ip-limit.guard';
import { DEPS, type Deps } from '../core/deps';
import { readFileCookie } from './cookie';
import { download, issueLink } from './flows/download';
import { readBody, upload } from './flows/upload';

class UploadQueryDto extends createZodDto(uploadQuerySchema) {}
class UploadedDto extends createZodDto(uploadedSchema) {}
class FileParamDto extends createZodDto(fileParamSchema) {}
class LinkRequestDto extends createZodDto(linkRequestSchema) {}
class FileLinkDto extends createZodDto(fileLinkSchema) {}
class DownloadQueryDto extends createZodDto(downloadQuerySchema) {}

@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** The body is the file itself; its type is decided from the content. */
  @Post()
  @IpLimit('upload')
  @ApiConsumes('application/octet-stream')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ZodResponse({ status: 201, type: UploadedDto })
  async upload(@CurrentAuth() auth: Auth, @Query() query: UploadQueryDto, @Req() request: Request) {
    const body = await readBody(request, this.deps.env.FILE_MAX_BYTES);
    return upload(this.deps, auth.userId, query, body);
  }

  @Post(':fileId/link')
  @HttpCode(200)
  @ZodResponse({ status: 200, type: FileLinkDto })
  link(
    @CurrentAuth() auth: Auth,
    @Param() { fileId }: FileParamDto,
    @Body() { variant }: LinkRequestDto,
  ) {
    return issueLink(this.deps, auth, fileId, variant);
  }

  /** Authorised by the signed link and the file cookie, so that `<img>` can use it. */
  @Public()
  @Get(':fileId/content')
  @ApiProduces('application/octet-stream')
  async content(
    @Param() { fileId }: FileParamDto,
    @Query() query: DownloadQueryDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const claims = {
      fileId,
      variant: query.v,
      userId: query.u,
      sessionId: query.s,
      expiresAt: query.e,
    };
    const file = await download(this.deps, claims, query.sig, readFileCookie(request));
    response.set({
      'Content-Type': file.mime,
      'Content-Disposition': `${file.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    });
    await pipeline(file.body, response).catch(() => response.destroy());
  }
}
