<?php
/** Display the published plans from Naho's public catalogue. */

add_action( 'init', static function () {
	wp_register_script(
		'naho-plans-editor',
		get_theme_file_uri( 'blocks/plans-editor.js' ),
		array( 'wp-blocks', 'wp-block-editor', 'wp-element' ),
		wp_get_theme()->get( 'Version' ),
		true
	);
	register_block_type( 'naho/plans', array(
		'api_version'     => 3,
		'editor_script'   => 'naho-plans-editor',
		'render_callback' => 'naho_render_plans',
	) );
} );

function naho_fetch_plans(): ?array {
	$url = defined( 'NAHO_PLANS_API_URL' ) ? NAHO_PLANS_API_URL : 'https://app.naho-app.fr/api/public/plans';
	$cache_key = 'naho_plans_' . md5( $url );
	$cached = get_transient( $cache_key );
	if ( is_array( $cached ) ) {
		return $cached;
	}

	// The URL is controlled by the installation, never by block attributes or visitors.
	$response = wp_remote_get( $url, array(
		'timeout'             => 3,
		'redirection'         => 0,
		'limit_response_size' => 256 * 1024,
		'headers'             => array( 'Accept' => 'application/json' ),
	) );
	if ( is_wp_error( $response ) || 200 !== wp_remote_retrieve_response_code( $response ) ) {
		return null;
	}

	$data = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( ! isset( $data['plans'] ) || ! is_array( $data['plans'] ) ) {
		return null;
	}
	set_transient( $cache_key, $data['plans'], MINUTE_IN_SECONDS );
	return $data['plans'];
}

function naho_quota_label( array $quota ): string {
	$limit = $quota['limit'];
	if ( null === $limit ) {
		return $quota['label'] . ' sans limite de forfait';
	}
	if ( 'active_properties' === $quota['key'] ) {
		return number_format_i18n( $limit ) . ' hébergement' . ( 1 === $limit ? '' : 's' ) . ( 1 === $limit ? ' actif' : ' actifs' )
			. ( 'soft' === $quota['type'] ? ' (quota indicatif)' : ' maximum' );
	}
	if ( 'storage_bytes' === $quota['key'] ) {
		return $quota['label'] . ' : ' . size_format( $limit, 1 );
	}
	$monthly_metrics = array( 'reservations_created', 'documents_generated', 'sms_sent', 'automations_executed' );
	$suffix = in_array( $quota['key'], $monthly_metrics, true ) ? ' par mois' : '';
	return $quota['label'] . ' : ' . number_format_i18n( $limit ) . $suffix
		. ( 'soft' === $quota['type'] ? ' (quota indicatif)' : '' );
}

function naho_render_plans(): string {
	$plans = naho_fetch_plans();
	if ( null === $plans ) {
		return '<p>Les tarifs sont temporairement indisponibles.</p>';
	}
	if ( ! $plans ) {
		return '<p>Aucun forfait disponible pour le moment.</p>';
	}

	$tax_labels = array( 'inclusive' => ' TTC', 'exclusive' => ' HT' );
	ob_start();
	?>
	<div <?php echo get_block_wrapper_attributes( array( 'class' => 'naho-plans' ) ); ?>>
		<?php foreach ( $plans as $plan ) : ?>
			<article class="naho-card naho-plan">
				<h2><?php echo esc_html( $plan['name'] ); ?></h2>
				<ul class="naho-plan__prices">
					<?php foreach ( $plan['prices'] as $price ) : ?>
						<?php
						$cents = $price['amountCents'];
						$amount = number_format( $cents / 100, 0 === $cents % 100 ? 0 : 2, ',', "\u{00A0}" );
						$interval = 'annual' === $price['period'] ? 'par an' : 'par mois';
						$tax_label = $tax_labels[ $price['taxBehavior'] ] ?? '';
						?>
						<li><strong><?php echo esc_html( $amount . ' €' ); ?></strong> <?php echo esc_html( $interval . $tax_label ); ?></li>
					<?php endforeach; ?>
				</ul>
				<ul class="naho-plan__quotas">
					<?php foreach ( $plan['quotas'] as $quota ) : ?>
						<li><?php echo esc_html( naho_quota_label( $quota ) ); ?></li>
					<?php endforeach; ?>
				</ul>
				<?php if ( $plan['modules'] ) : ?>
					<h3>Modules inclus</h3>
					<ul>
						<?php foreach ( $plan['modules'] as $module ) : ?>
							<li><?php echo esc_html( $module ); ?></li>
						<?php endforeach; ?>
					</ul>
				<?php endif; ?>
			</article>
		<?php endforeach; ?>
	</div>
	<?php
	return ob_get_clean();
}
