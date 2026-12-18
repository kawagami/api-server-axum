use crate::{state::AppState, structs::features::Feature};
use axum::Router;

use super::{
    admin_blog_comments, admin_blogs, admin_games, admin_gov_tenders, admin_messages, admin_stats,
    admin_vocab, app_settings, audit_logs, auth, images, logs, members, metrics, permissions,
    roles, torrents, users, with_feature, ws,
};

pub fn new(state: AppState) -> Router<AppState> {
    Router::new()
        .nest("/auth", auth::new(state.clone()))
        .nest("/users", users::new(state.clone()))
        .nest("/roles", roles::new(state.clone()))
        .nest("/permissions", permissions::new(state.clone()))
        .nest("/audit_logs", audit_logs::new(state.clone()))
        .nest("/logs", logs::new(state.clone()))
        .nest("/metrics", metrics::new(state.clone()))
        .nest("/members", members::new(state.clone()))
        .nest("/ws", ws::admin(state.clone()))
        .nest(
            "/blogs",
            with_feature(
                state.clone(),
                Feature::Blog,
                admin_blogs::new(state.clone()),
            ),
        )
        .nest(
            "/blog_comments",
            with_feature(
                state.clone(),
                Feature::Blog,
                admin_blog_comments::new(state.clone()),
            ),
        )
        .nest(
            "/images",
            with_feature(state.clone(), Feature::Blog, images::new(state.clone())),
        )
        .nest(
            "/torrents",
            with_feature(
                state.clone(),
                Feature::Torrents,
                torrents::new(state.clone()),
            ),
        )
        .nest(
            "/games",
            with_feature(
                state.clone(),
                Feature::Games,
                admin_games::new(state.clone()),
            ),
        )
        .nest(
            "/gov_tenders",
            with_feature(
                state.clone(),
                Feature::GovTenders,
                admin_gov_tenders::new(state.clone()),
            ),
        )
        .nest("/stats", admin_stats::new(state.clone()))
        .nest(
            "/vocab",
            with_feature(
                state.clone(),
                Feature::Vocab,
                admin_vocab::new(state.clone()),
            ),
        )
        .nest(
            "/messages",
            with_feature(
                state.clone(),
                Feature::Message,
                admin_messages::new(state.clone()),
            ),
        )
        .nest("/settings", app_settings::new(state))
}
