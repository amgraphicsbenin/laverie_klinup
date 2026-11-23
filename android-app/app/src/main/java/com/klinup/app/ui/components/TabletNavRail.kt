package com.klinup.app.ui.components

import android.graphics.BitmapFactory
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavController
import androidx.navigation.compose.currentBackStackEntryAsState
import com.klinup.app.R
import com.klinup.app.data.local.AppPreferences
import com.klinup.app.data.repository.KlinUpRepository
import com.klinup.app.ui.navigation.Screen
import com.klinup.app.ui.theme.klinUpColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val RailBlue = Color(0xFF2600F5)
private val RailWhite = Color(0xFFFFFFFF)

@Composable
fun TabletNavRail(
    navController: NavController,
    modifier: Modifier = Modifier
) {
    val navBackStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = navBackStackEntry?.destination?.route
    val haptics = LocalHapticFeedback.current
    val colors = MaterialTheme.klinUpColors

    val railColor = RailBlue
    val pillColor = if (colors.isDark) Color(0xFF000000) else RailWhite
    val activeContentColor = if (colors.isDark) RailWhite else RailBlue
    val inactiveColor = if (colors.isDark) Color(0xFFC7D2FE) else RailWhite.copy(alpha = 0.88f)

    val currentUser by KlinUpRepository.currentUser.collectAsState()
    val avatarVersion by AppPreferences.avatarVersion.collectAsState()
    val canCreateOrders = currentUser?.canCreateOrders ?: true
    val screens = remember(canCreateOrders) {
        Screen.bottomNavScreens.filter { it != Screen.CreerCommande || canCreateOrders }
    }

    val userId = currentUser?.id.orEmpty()
    val avatar by produceState<ImageBitmap?>(null, userId, avatarVersion) {
        value = if (userId.isBlank()) null else withContext(Dispatchers.IO) {
            val f = AppPreferences.avatarFile(userId)
            if (!f.exists()) null else runCatching {
                val opts = BitmapFactory.Options().apply { inSampleSize = 2 }
                BitmapFactory.decodeFile(f.absolutePath, opts)?.asImageBitmap()
            }.getOrNull()
        }
    }

    val initials = remember(currentUser?.prenom, currentUser?.nom, currentUser?.email) {
        val parts = listOfNotNull(
            currentUser?.prenom?.trim()?.takeIf { it.isNotEmpty() },
            currentUser?.nom?.trim()?.takeIf { it.isNotEmpty() }
        )
        when {
            parts.size >= 2 -> "${parts[0].first()}${parts[1].first()}".uppercase()
            parts.size == 1 -> parts[0].take(2).uppercase()
            !currentUser?.email.isNullOrBlank() -> currentUser!!.email!!.take(2).uppercase()
            else -> "KU"
        }
    }

    Surface(
        modifier = modifier
            .width(88.dp)
            .fillMaxHeight(),
        shape = RoundedCornerShape(topEnd = 28.dp, bottomEnd = 28.dp),
        color = railColor,
        shadowElevation = 0.dp
    ) {
        Column(
            modifier = Modifier
                .fillMaxHeight()
                .windowInsetsPadding(
                    WindowInsets.statusBars
                        .union(WindowInsets.navigationBars)
                        .union(WindowInsets.displayCutout)
                )
                .padding(horizontal = 8.dp, vertical = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            // Logo officiel de la laverie
            Box(
                modifier = Modifier
                    .padding(vertical = 4.dp)
                    .size(48.dp)
                    .clip(RoundedCornerShape(15.dp))
                    .background(RailWhite.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center
            ) {
                Image(
                    painter = painterResource(id = R.drawable.klinup_logo_brand),
                    contentDescription = "Logo Pressing Pro",
                    contentScale = ContentScale.Fit,
                    colorFilter = ColorFilter.tint(RailWhite),
                    modifier = Modifier.size(32.dp)
                )
            }

            Spacer(modifier = Modifier.height(20.dp))

            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                screens.forEach { screen ->
                    val isSelected = currentRoute == screen.route
                    val interactionSource = remember { MutableInteractionSource() }
                    val isPressed by interactionSource.collectIsPressedAsState()

                    val scale by animateFloatAsState(
                        targetValue = if (isPressed) 0.94f else 1f,
                        animationSpec = spring(
                            dampingRatio = Spring.DampingRatioMediumBouncy,
                            stiffness = Spring.StiffnessMedium
                        ),
                        label = "rail_scale_${screen.route}"
                    )

                    val containerBg by animateColorAsState(
                        targetValue = if (isSelected) pillColor else Color.Transparent,
                        animationSpec = tween(durationMillis = 220),
                        label = "rail_bg_${screen.route}"
                    )

                    val contentTint by animateColorAsState(
                        targetValue = if (isSelected) activeContentColor else inactiveColor,
                        animationSpec = tween(durationMillis = 220),
                        label = "rail_tint_${screen.route}"
                    )

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .graphicsLayer {
                                scaleX = scale
                                scaleY = scale
                            }
                            .clip(RoundedCornerShape(16.dp))
                            .clickable(
                                interactionSource = interactionSource,
                                indication = null,
                                role = Role.Tab,
                                onClick = {
                                    if (currentRoute != screen.route) {
                                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        navController.navigate(screen.route) {
                                            popUpTo(Screen.Accueil.route) { saveState = true }
                                            launchSingleTop = true
                                            restoreState = true
                                        }
                                    }
                                }
                            )
                            .semantics {
                                contentDescription = screen.title
                                selected = isSelected
                            }
                            .padding(vertical = 6.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .width(54.dp)
                                .height(34.dp)
                                .clip(RoundedCornerShape(17.dp))
                                .background(containerBg),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                painter = painterResource(id = screen.iconRes),
                                contentDescription = null,
                                tint = contentTint,
                                modifier = Modifier.size(21.dp)
                            )
                        }
                        Text(
                            text = screen.title,
                            fontSize = 10.5.sp,
                            fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                            color = if (isSelected) RailWhite else inactiveColor,
                            maxLines = 1,
                            overflow = TextOverflow.Clip
                        )
                    }
                }
            }

            // Cercle du profil utilisateur
            if (currentUser != null) {
                val isProfileSelected = currentRoute == Screen.Profil.route
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(RailWhite.copy(alpha = 0.2f))
                        .border(
                            width = if (isProfileSelected) 2.5.dp else 1.5.dp,
                            color = if (isProfileSelected) RailWhite else RailWhite.copy(alpha = 0.7f),
                            shape = CircleShape
                        )
                        .clickable(role = Role.Button) {
                            if (currentRoute != Screen.Profil.route) {
                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                navController.navigate(Screen.Profil.route) {
                                    popUpTo(Screen.Accueil.route) { saveState = true }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            }
                        }
                        .semantics { contentDescription = "Profil utilisateur" },
                    contentAlignment = Alignment.Center
                ) {
                    val bmp = avatar
                    if (bmp != null) {
                        Image(
                            bitmap = bmp,
                            contentDescription = "Photo de profil",
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    } else {
                        Text(
                            text = initials,
                            color = RailWhite,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }
        }
    }
}
