import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod';
import { AuthGuard } from './common/auth.guard';
import { ErrorFilter } from './common/error.filter';
import { IpLimitGuard } from './common/ip-limit.guard';
import type { Env } from './config/env.schema';
import { InfraModule } from './infra/infra.module';
import { AuthModule } from './modules/auth/auth.module';
import { BlocksModule } from './modules/blocks/blocks.module';
import { ChatsModule } from './modules/chats/chats.module';
import { CoreModule } from './modules/core/core.module';
import { FilesModule } from './modules/files/files.module';
import { InvitesModule } from './modules/invites/invites.module';
import { MembersModule } from './modules/members/members.module';
import { MessagesModule } from './modules/messages/messages.module';
import { ReadsModule } from './modules/reads/reads.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { SearchModule } from './modules/search/search.module';
import { SyncModule } from './modules/sync/sync.module';
import { DevicesModule } from './modules/devices/devices.module';
import { MetricsModule } from './modules/metrics/metrics.module';
import { ModerationModule } from './modules/moderation/moderation.module';
import { UsersModule } from './modules/users/users.module';

@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        InfraModule.register(env),
        CoreModule,
        AuthModule,
        DevicesModule,
        UsersModule,
        BlocksModule,
        ChatsModule,
        MembersModule,
        InvitesModule,
        MessagesModule,
        ReadsModule,
        SyncModule,
        SearchModule,
        FilesModule,
        RealtimeModule,
        ModerationModule,
        MetricsModule,
      ],
      providers: [
        { provide: APP_PIPE, useClass: ZodValidationPipe },
        { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
        { provide: APP_FILTER, useClass: ErrorFilter },
        // Order matters: the per-IP limit applies before any credential is checked.
        { provide: APP_GUARD, useClass: IpLimitGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
    };
  }
}
